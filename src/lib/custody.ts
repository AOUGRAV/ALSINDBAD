import { baseAmount, cashAmount, toSar, type CashTransfer, type Entry } from './domain';

export function custodyFundBalance(entries: Entry[], fundId: string) {
  const rows = entries.filter(entry => !entry.voided_at && entry.custody_fund_id === fundId);
  let received = 0;
  let spent = 0;
  for (const row of rows) {
    if (row.kind === 'funding') received += baseAmount(row, row.paid);
    if (row.kind === 'expense') spent += baseAmount(row, row.paid);
  }
  return { rows, received, spent, remaining: received - spent };
}

export type CashAccount = 'cash' | 'bank';
export const cashAccount = (method: Entry['method']): CashAccount => method === 'cash' ? 'cash' : 'bank';
export type CustodyRow = {
  id: string; date: string; created_at: string; amount: number; balance: number; cash: number; bank: number;
  cashBalance: number; bankBalance: number;
} & ({ entry: Entry; parts?: Entry[]; transfer?: never } | { transfer: CashTransfer; entry?: never; parts?: never });

export function custodyLedger(entries: Entry[], transfers: CashTransfer[] = []) {
  const rows: CustodyRow[] = [];
  for (const entry of entries) {
    const amount = cashAmount(entry, true);
    if (!amount) continue;
    const account = cashAccount(entry.method);
    rows.push({ id: entry.id, date: entry.date, created_at: entry.created_at, entry, amount, balance: 0, cashBalance: 0, bankBalance: 0,
      cash: account === 'cash' ? amount : 0, bank: account === 'bank' ? amount : 0 });
  }
  for (const transfer of transfers) {
    if (transfer.voided_at) continue;
    const amount = toSar(transfer.amount, transfer.rate);
    const cash = transfer.from_account === 'cash' ? -amount : amount;
    rows.push({ id: transfer.id, date: transfer.date, created_at: transfer.created_at, transfer,
      amount: 0, balance: 0, cashBalance: 0, bankBalance: 0, cash, bank: -cash });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const movements: CustodyRow[] = [];
  const grouped = new Map<string, CustodyRow>();
  for (const row of rows) {
    const entry = row.entry;
    if (!entry?.debt_movement_id) { movements.push(row); continue; }
    // A single payment can settle a debt and record its excess as an advance.
    const key = JSON.stringify([entry.debt_movement_id, row.date, row.created_at, entry.party, entry.scope, entry.method,
      entry.currency, entry.rate, Math.sign(row.amount)]);
    const first = grouped.get(key);
    if (first?.entry) {
      first.parts ??= [first.entry];
      first.parts.push(entry);
      first.amount += row.amount;
      first.cash += row.cash;
      first.bank += row.bank;
    } else {
      grouped.set(key, row);
      movements.push(row);
    }
  }
  let cash = 0, bank = 0;
  for (const row of movements) {
    cash += row.cash;
    bank += row.bank;
    row.cashBalance = cash;
    row.bankBalance = bank;
    row.balance = cash + bank;
  }
  return movements;
}

export function custodyPeriod(rows: CustodyRow[], from = '', to = '') {
  const eligible = rows.filter(row => !to || row.date <= to);
  const period = eligible.filter(row => !from || row.date >= from);
  const opening = eligible.filter(row => from && row.date < from).reduce((sum, row) => sum + row.amount, 0);
  const incoming = period.reduce((sum, row) => sum + Math.max(0, row.amount), 0);
  const outgoing = period.reduce((sum, row) => sum + Math.max(0, -row.amount), 0);
  const cash = eligible.reduce((sum, row) => sum + row.cash, 0);
  const bank = eligible.reduce((sum, row) => sum + row.bank, 0);
  return { rows: period, opening, incoming, outgoing, remaining: opening + incoming - outgoing, cash, bank };
}
