import { debtPrincipal, debtSide, rateForSarTotal, toSar, type Entry } from './domain';

export type MovementDirection = 'take' | 'give';
export type DebtMovement = Pick<Entry, 'id' | 'party' | 'date' | 'currency' | 'scope' | 'amount' | 'rate' | 'method' | 'description' | 'category' | 'opening'> &
  { direction: MovementDirection; separate: boolean };
export type MovementAllocation = { debt_id: string; amount: number };
export type EntryRevision = Pick<Entry, 'id' | 'revision'>;
type Balance = Pick<Entry, 'currency' | 'scope' | 'amount'>;

export const debtAccountKey = (party: string) => party.trim().toLowerCase();
export const movementDirection = (entry: Pick<Entry, 'kind'>): MovementDirection => entry.kind === 'borrow' || entry.kind === 'collect' ? 'take' : 'give';

function paymentTotals(entries: Entry[]) {
  const amounts = new Map<string, number>();
  for (const entry of entries) if (!entry.voided_at && entry.settles_id) {
    amounts.set(entry.settles_id, (amounts.get(entry.settles_id) ?? 0) + entry.amount);
  }
  return amounts;
}

export function debtAccounts(entries: Entry[]) {
  const payments = paymentTotals(entries);
  const accounts = new Map<string, { key: string; name: string; entries: Entry[]; balances: Map<string, Balance>; open: { entry: Entry; amount: number }[] }>();
  for (const entry of entries) {
    const principal = debtPrincipal(entry);
    if (entry.voided_at || (!principal && !entry.settles_id)) continue;
    const key = debtAccountKey(entry.party);
    const account = accounts.get(key) ?? { key, name: entry.party, entries: [], balances: new Map<string, Balance>(), open: [] };
    account.entries.push(entry);
    if (principal > 0) {
      const { currency, scope } = entry;
      const balanceKey = currency + '/' + scope;
      const outstanding = principal - (payments.get(entry.id) ?? 0);
      if (outstanding > 0) account.open.push({ entry, amount: outstanding });
      const sign = debtSide(entry) === 'receivable' ? 1 : -1;
      account.balances.set(balanceKey, { currency, scope, amount: (account.balances.get(balanceKey)?.amount ?? 0) + sign * outstanding });
    }
    accounts.set(key, account);
  }
  return [...accounts.values()].sort((a, b) => a.name.localeCompare(b.name));
}

type PlanInput = Pick<DebtMovement, 'party' | 'currency' | 'scope' | 'date' | 'direction' | 'amount' | 'separate' | 'opening'>;
export function settlementChoices(entries: Entry[], party: string, direction: MovementDirection, date: string) {
  const key = debtAccountKey(party);
  const opposite = direction === 'take' ? 'receivable' : 'payable';
  const paid = paymentTotals(entries);
  return entries.filter(e => !e.voided_at && e.date <= date && debtAccountKey(e.party) === key && debtSide(e) === opposite)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id.localeCompare(b.id)))
    .map(entry => ({ entry, balance: debtPrincipal(entry) - (paid.get(entry.id) ?? 0) })).filter(({ balance }) => balance > 0);
}

export function planDebtMovement(entries: Entry[], movement: PlanInput) {
  const allocations: MovementAllocation[] = [];
  let remaining = movement.amount;
  if (!Number.isSafeInteger(remaining) || remaining <= 0 || movement.separate || movement.opening) return { allocations, remaining };
  for (const { entry: debt, balance } of settlementChoices(entries, movement.party, movement.direction, movement.date)) {
    if (debt.currency !== movement.currency || debt.scope !== movement.scope) continue;
    const amount = Math.min(remaining, balance);
    allocations.push({ debt_id: debt.id, amount });
    remaining -= amount;
    if (remaining === 0) break;
  }
  return { allocations, remaining };
}

export function convertLinkedPayment(payment: Entry, currency: Entry['currency'], debtRate: number) {
  const total = toSar(payment.amount, payment.rate);
  const scaledRate = BigInt(Math.round(debtRate * 1_000_000));
  if (scaledRate <= 0n) return null;
  const amount = Number((BigInt(total) * 1_000_000n + scaledRate / 2n) / scaledRate);
  if (amount < 1 || amount > 100_000_000_000) return null;
  const rate = currency === 'SAR' ? 1 : toSar(amount, debtRate) === total ? debtRate : rateForSarTotal(amount, total);
  return rate !== null && toSar(amount, rate) === total ? { amount, rate } : null;
}
