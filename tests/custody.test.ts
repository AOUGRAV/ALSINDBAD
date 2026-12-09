import assert from 'node:assert/strict';
import { test } from 'node:test';
import { custodyFundBalance, custodyLedger, custodyPeriod } from '../src/lib/custody';
import { debtPrincipal, entrySchema, summary, type CashTransfer, type Entry } from '../src/lib/domain';
import { sampleData } from './fixtures';
import { debtAccounts } from '../src/lib/debt-accounts';

const template = sampleData().entries[0];
const entry = (id: string, amount: number, changes: Partial<Entry> = {}): Entry => ({
  ...template, id, date: '2026-11-01', created_at: id, amount, paid: amount, method: 'cash', ...changes,
});

test('separate funds reconcile funding and expenses without changing the main custody balance', () => {
  const residence = [970000, 65000, 76300, 100000, 14375, 20000, 230000, 5750, 25000, 40000];
  const insurance = [200000, 100000, 86000, 100000, 86000, 100000, 86000, 100000, 86000];
  const entries = [entry('main', 100_000), entry('r1', 1_700_000, { custody_fund_id: 'residence' }),
    entry('i1', 760_000, { custody_fund_id: 'insurance' }), entry('i2', 800_000, { custody_fund_id: 'insurance' }),
    ...residence.map((amount, i) => entry(`r${i + 2}`, amount, { kind: 'expense', custody_fund_id: 'residence' })),
    ...insurance.map((amount, i) => entry(`i${i + 3}`, amount, { kind: 'expense', custody_fund_id: 'insurance' })),
    entry('voided', 51200, { kind: 'expense', custody_fund_id: 'residence', voided_at: '2026-11-24' }),
  ];
  const first = custodyFundBalance(entries, 'residence');
  const second = custodyFundBalance(entries, 'insurance');
  assert.deepEqual([first.received, first.spent, first.remaining], [1_700_000, 1_546_425, 153_575]);
  assert.deepEqual([second.received, second.spent, second.remaining], [1_560_000, 944_000, 616_000]);
  assert.equal(custodyPeriod(custodyLedger(entries)).remaining, 100_000);
  assert.equal(summary(entries).expenses, 2_490_425);
});

test('new owner funds accumulate and only actual payments leave the running balance', () => {
  const entries = [
    entry('1', 10_000_000),
    entry('2', 3_000_000, { kind: 'purchase', paid: 1_000_000 }),
    entry('3', 2_000_000, { kind: 'repay', settles_id: '2' }),
    entry('4', 500_000, { kind: 'expense', method: 'card' }),
    entry('5', 1_000_000, { date: '2026-11-24', method: 'bank' }),
    entry('6', 900_000, { kind: 'borrow', opening: true }),
    entry('7', 800_000, { kind: 'expense', voided_at: '2026-11-24T00:00:00Z' }),
  ];
  const all = custodyPeriod(custodyLedger(entries));
  assert.equal(all.incoming, 11_000_000);
  assert.equal(all.outgoing, 3_500_000);
  assert.equal(all.remaining, 7_500_000);
  assert.equal(all.cash, 7_000_000);
  assert.equal(all.bank, 500_000);
  const later = custodyPeriod(custodyLedger(entries), '2026-11-20', '2026-11-24');
  assert.equal(later.opening, 6_500_000);
  assert.equal(later.remaining, 7_500_000);
  assert.equal(later.incoming, 1_000_000);
});

test('cash-to-bank transfers affect account balances without creating an expense', () => {
  const transfer: CashTransfer = { id: '2', date: '2026-11-02', created_at: '2', amount: 10000, currency: 'USD',
    rate: 3.75, from_account: 'cash', notes: '', revision: 1, voided_at: null };
  const period = custodyPeriod(custodyLedger([entry('1', 100_000)], [transfer]));
  assert.equal(period.remaining, 100_000);
  assert.equal(period.cash, 62_500);
  assert.equal(period.bank, 37_500);
  assert.equal(period.outgoing, 0);
  assert.equal(custodyPeriod(custodyLedger([entry('1', 100_000)], [{ ...transfer, voided_at: '2026-11-24' }])).cash, 100_000);
});

test('a split debt payment appears once in custody and leaves running bank and cash balances intact', () => {
  const date = '2026-12-02';
  const movement = {date, created_at: 'same-write', debt_movement_id: 'movement', party: 'Lender'};
  const entries = [entry('cash', 5_000_000), entry('bank', 6_500_000, {method: 'bank'}),
    entry('payment', 4_000_000, {...movement, kind: 'repay', settles_id: 'loan'}),
    entry('extra', 500_000, {...movement, kind: 'lend'})];
  const rows = custodyLedger(entries);
  assert.equal(rows.length, 3);
  const payment = rows.at(-1)!;
  assert.equal(payment.amount, -4_500_000);
  assert.equal(payment.parts?.length, 2);
  assert.equal(payment.cashBalance, 500_000);
  assert.equal(payment.bankBalance, 6_500_000);
  assert.equal(custodyPeriod(rows, date).outgoing, 4_500_000);
  assert.equal(custodyLedger([...entries.slice(0, -1), {...entries.at(-1)!, method: 'bank'}]).length, 4);
});

test('optional notes accept existing records and enforce the length limit', () => {
  assert.equal(entrySchema.parse(template).notes, undefined);
  assert.equal(entrySchema.parse({ ...template, notes: '  فاتورة تخص الشحنة الثانية\nملاحظة إضافية  ' }).notes,
    'فاتورة تخص الشحنة الثانية\nملاحظة إضافية');
  assert.equal(entrySchema.safeParse({ ...template, notes: 'x'.repeat(2001) }).success, false);
});

test('correcting an invoice payment restores custody and keeps the purchase and supplier balance', () => {
  const funding = entry('1', 100000);
  const invoice = entry('2', 25000, { kind: 'purchase' });
  assert.equal(custodyPeriod(custodyLedger([funding, invoice])).remaining, 75000);
  const external = { ...invoice, paid_outside_custody: true };
  assert.equal(custodyPeriod(custodyLedger([funding, external])).remaining, 100000);
  assert.equal(summary([funding, external]).cash, 100000);
  assert.equal(summary([funding, external]).purchases, 25000);
  assert.equal(debtPrincipal(external), 0);
  const unpaid = { ...invoice, paid: 0 };
  assert.equal(custodyPeriod(custodyLedger([funding, unpaid])).remaining, 100000);
  assert.equal(debtPrincipal(unpaid), 25000);
  assert.equal(entrySchema.safeParse({ ...template, paid_outside_custody: true }).success, false);
});

test('excluding debt movements from custody retains their accounts and balances', () => {
  const entries = [entry('1', 100000, { kind: 'borrow', party: 'Lender' }),
    entry('2', 25000, { kind: 'lend', party: 'Borrower' })];
  const excluded = entries.map(item => ({ ...item, custody_excluded: true }));
  assert.deepEqual(debtAccounts(excluded), debtAccounts(entries).map(account => ({
    ...account, entries: account.entries.map(item => ({ ...item, custody_excluded: true })),
    open: account.open.map(item => ({ ...item, entry: { ...item.entry, custody_excluded: true } })),
  })));
  assert.equal(summary(excluded).receivable, summary(entries).receivable);
  assert.equal(summary(excluded).payable, summary(entries).payable);
  assert.equal(custodyLedger(excluded).length, 0);
  assert.equal(custodyPeriod(custodyLedger(entries)).remaining, 75000);
});
