import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { convertLinkedPayment, debtAccounts, settlementChoices } from '../src/lib/debt-accounts';
import { emptyData, prepareDebtEntry } from '../src/lib/domain';

const fields = {
  party: 'Adel', date: '2026-11-09', created_at: '2026-11-09T12:00:00Z', scope: 'business' as const,
  currency: 'SAR' as const, rate: 1, method: 'cash' as const, opening: false, description: 'Debt', category: 'Debts',
};

test('the account keeps separate scope balances after an explicitly linked payment', () => {
  const data = emptyData();
  const first = prepareDebtEntry({ ...fields, id: randomUUID(), date: '2026-11-07', amount: 10000, direction: 'payable' }, data);
  const second = prepareDebtEntry({ ...fields, id: randomUUID(), party: 'ADEL', date: '2026-11-08', amount: 5000, direction: 'payable' }, data);
  const personal = prepareDebtEntry({ ...fields, id: randomUUID(), scope: 'personal', amount: 9999, direction: 'payable' }, data);
  const existingPayment = prepareDebtEntry({ ...fields, id: randomUUID(), debt: first, amount: 2500 }, { ...data, entries: [first] });
  const entries = [second, personal, existingPayment, first];
  const [account] = debtAccounts(entries);
  assert.equal(account.entries.length, 4);
  assert.deepEqual([...account.balances.values()].map(balance => balance.amount), [-12500, -9999]);
});

test('a selected loan can receive the whole payment even with earlier loans still open', () => {
  const data = emptyData();
  const older = prepareDebtEntry({ ...fields, id: randomUUID(), date: '2026-11-07', amount: 11_250_000, direction: 'payable' }, data);
  const selected = prepareDebtEntry({ ...fields, id: randomUUID(), date: '2026-11-08', amount: 25_000_000, direction: 'payable' }, data);
  data.entries.push(older, selected);
  const choices = settlementChoices(data.entries, fields.party, 'give', fields.date);
  assert.deepEqual(choices.map(({ entry, balance }) => [entry.id, balance]), [[older.id, older.amount], [selected.id, selected.amount]]);
  const payment = prepareDebtEntry({ ...fields, id: randomUUID(), debt: choices[1].entry, amount: 25_000_000 }, data);
  assert.equal(payment.settles_id, selected.id);
  data.entries.push(payment);
  assert.deepEqual(settlementChoices(data.entries, fields.party, 'give', fields.date), [{ entry: older, balance: older.amount }]);
});

test('payment conversion preserves the SAR amount, including when the converted units round', () => {
  const data = emptyData();
  const debt = prepareDebtEntry({ ...fields, id: randomUUID(), amount: 99_999, direction: 'payable' }, data);
  const payment = prepareDebtEntry({ ...fields, id: randomUUID(), debt, amount: 25_601 }, { ...data, entries: [debt] });
  const converted = convertLinkedPayment(payment, 'GBP', 5);
  assert.deepEqual(converted, { amount: 5120, rate: 5.000195 });
  assert.deepEqual(convertLinkedPayment({ ...payment, ...converted!, currency: 'GBP' }, 'SAR', 1), { amount: 25_601, rate: 1 });
  assert.equal(convertLinkedPayment({ ...payment, amount: 1 }, 'GBP', 5), null);
});
