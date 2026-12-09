import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleData } from './fixtures';
import { cashAmount, preparePurchaseInvoice } from '../src/lib/domain';
import { accountStatementReport, containerReport, custodyReport, personCustodyReport, type StatementMovement } from '../src/lib/detail-reports';
import { containerCost } from '../src/lib/manifest';
import { custodyLedger, custodyPeriod } from '../src/lib/custody';

test('a person custody statement reconciles both exports, preserves original amounts, and excludes other funds', () => {
  const common = { ...sampleData().entries[0], date: '2026-12-06', created_at: '2026-12-06T12:00:00Z', custody_fund_id: 'fund' };
  const funding = { ...common, id: 'funding', kind: 'funding' as const, amount: 1_700_000, paid: 1_700_000 };
  const expense = { ...common, id: 'expense', date: '2026-12-07', kind: 'expense' as const, currency: 'GBP' as const,
    amount: 300_000, paid: 300_000, rate: 5, notes: 'ملاحظة المصروف' };
  const entries = [expense, funding, { ...expense, id: 'voided', voided_at: '2026-12-08' }, { ...expense, id: 'other', custody_fund_id: 'other' }];
  const fund = { id: 'fund', person: 'خالد', purpose: 'إقامة / تأمينات', revision: 1 };
  const excel = personCustodyReport(entries, fund, 'ar', 'excel');
  const pdf = personCustodyReport(entries, fund, 'ar', 'pdf');
  assert.deepEqual(excel.summary.rows.map(row => row.slice(1)), [[17000, 3400], [-15000, -3000], [2000, 400]]);
  assert.deepEqual(pdf.summary.rows, excel.summary.rows);
  const rows = excel.tables[0].rows;
  assert.equal(rows.length, 2);
  assert.match(String(rows[1][1]), /3,000\.00 GBP\nملاحظة المصروف/);
  assert.deepEqual(rows.map(row => row.slice(2)), [['', '', 17000, 3400, 17000, 3400], [-15000, -3000, '', '', 2000, 400]]);
  assert.deepEqual(pdf.tables[0].rows[1].slice(2), ['-15,000.00 SAR\n-3,000.00 GBP', '', '2,000.00 SAR\n400.00 GBP']);
  assert.equal(excel.tables[0].columns[2].format, 'signed-money');
  assert.equal(excel.filename, 'خالد - إقامة - تأمينات - كشف عهدة');
});

test('account statements use the party name and separate signed debits from credits in date order', () => {
  const common = { currency: 'SAR', scope: 'business', date: '2026-12-06', created_at: '2026-12-06T13:00:00Z', opening: false } as const;
  const movements: StatementMovement[] = [
    { ...common, amount: 25_000_000, label: 'أعطيته', description: 'أعطيته', kind: 'repay' },
    { ...common, date: '2026-11-05', amount: 25_000_000, label: 'أخذت منه', description: 'دين', kind: 'borrow' },
    { ...common, currency: 'GBP', amount: 1800, label: 'فاتورة آجلة', description: 'فاتورة آجلة', kind: 'purchase', notes: 'مرجع 10' },
    { ...common, currency: 'GBP', amount: 200, label: 'رصيد افتتاحي لنا', description: 'رصيد افتتاحي لنا', kind: 'lend', opening: true },
  ];
  const report = accountStatementReport('عادل', [{ ...common, amount: 0 }, { ...common, currency: 'GBP', amount: -1600 }], movements, 'ملاحظة الحساب', 'ar');
  assert.match(report.filename, /^عادل - كشف حساب - \d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(report.tables[0].columns.map(column => column.title), ['التاريخ', 'البيان', 'مدين', 'دائن']);
  assert.deepEqual(report.tables[0].rows.map(row => row.slice(2)), [
    ['', '250,000.00 SAR\n50,000.00 GBP'], ['-250,000.00 SAR\n-50,000.00 GBP', ''], ['', '18.00 GBP'], ['-2.00 GBP', ''],
  ]);
  assert.deepEqual(report.tables[1].rows, [
    ['تجاري · SAR', '250,000.00 SAR\n50,000.00 GBP', '-250,000.00 SAR\n-50,000.00 GBP', 'مسدّد\n0.00 SAR\n0.00 GBP'],
    ['تجاري · GBP', '0.00 GBP', '0.00 GBP', 'المتبقي له\n16.00 GBP'],
  ]);
  assert.deepEqual(report.tables[2].rows, [['ملاحظة الحساب']]);
});

test('container exports contain only loaded quantities and their allocated cost, plus active linked expenses', () => {
  const data = sampleData(), container = data.containers[0];
  const invoice = preparePurchaseInvoice({ id: crypto.randomUUID(), date: '2026-11-24', created_at: '2026-11-24T12:00:00Z',
    party: 'Supplier', description: 'Invoice', category: 'Goods', currency: 'SAR', method: 'cash', rate: 1,
    invoice_number: '156916', invoice_vat_percent: 0, notes: '=1+1',
    invoice_items: [{ name: 'Oil', quantity: 20, unit: 'carton', unit_price: 22400 }],
  }, data);
  data.entries.push(invoice);
  data.invoice_loads.push({ entry_id: invoice.id, item_index: 0, container_id: container.id, quantity: 5, cost_sar: 112000 });
  const expense = data.entries.find(row => row.kind === 'expense')!;
  const before = cashAmount(expense, true);
  expense.container_id = container.id;
  expense.notes = 'Transport note';
  data.entries.push({ ...expense, id: crypto.randomUUID(), voided_at: invoice.created_at });
  const report = containerReport(data, container, 'ar');
  assert.deepEqual(report.tables[0].rows[0], ['156916', 'Supplier', 'Oil', 'Oil', 'carton', 5, 224, 1120, 224, '=1+1']);
  assert.equal(report.tables[1].rows.length, 1);
  assert.equal(report.tables[1].rows[0].at(-1), 'Transport note');
  assert.equal(report.summary.rows[2][1], containerCost(data, container).total / 100);
  assert.equal(cashAmount(expense, true), before);
});

test('container statements include both product names and exclude only selected lines and their allocated cost', () => {
  const data = sampleData(), container = data.containers[0];
  const invoice = preparePurchaseInvoice({ id: crypto.randomUUID(), date: '2026-11-28', created_at: '2026-11-28T12:00:00Z',
    party: 'Supplier', description: 'Invoice', category: 'Goods', currency: 'SAR', method: 'cash', rate: 1,
    invoice_number: 'BILINGUAL-1', invoice_items: [
      { name: 'زيت فاتيكا 200 مل', name_en: 'Vatika Oil 200 ml', quantity: 20, unit: 'كرتون', unit_price: 22400 },
      { name: 'شنطة موقد غاز', name_en: 'Gas Stove Bag', export_excluded: true, quantity: 3, unit: 'كرتون', unit_price: 10000 },
    ],
  }, data);
  data.entries.push(invoice);
  data.invoice_loads.push({ entry_id: invoice.id, item_index: 0, container_id: container.id, quantity: 5, cost_sar: 128800 },
    { entry_id: invoice.id, item_index: 1, container_id: container.id, quantity: 2, cost_sar: 23000 });
  const before = JSON.stringify(data), originalCost = containerCost(data, container);
  for (const lang of ['ar', 'en'] as const) {
    const report = containerReport(data, container, lang);
    assert.deepEqual(report.tables[0].rows[0].slice(2, 6), ['زيت فاتيكا 200 مل', 'Vatika Oil 200 ml', 'كرتون', 5]);
    assert.equal(report.tables[0].columns[3].direction, 'ltr');
    assert.equal(report.tables[0].rows.some(row => row.includes('Gas Stove Bag')), false);
    assert.equal(report.summary.rows[2][1], (originalCost.total - 23000) / 100);
    assert.equal(report.tables[0].rows.reduce((sum, row) => sum + Number(row[7]), 0), report.summary.rows[0][1]);
  }
  assert.equal(JSON.stringify(data), before);
  assert.equal(invoice.invoice_items?.[0].name_en, 'Vatika Oil 200 ml');
  assert.equal(invoice.invoice_items?.[1].export_excluded, true);
});

test('custody export reconciles opening and closing balances, preserves transfers, and separates excluded movements', () => {
  const data = sampleData();
  data.entries.forEach((entry, index) => {
    entry.date = index === 0 ? '2026-11-01' : '2026-11-24';
    entry.created_at = `${entry.date}T12:00:${String(index).padStart(2, '0')}Z`;
  });
  data.entries.at(-1)!.custody_excluded = true;
  data.cash_transfers = [{ id: crypto.randomUUID(), date: '2026-11-24', created_at: '2026-11-24T18:00:00Z',
    amount: 10000, currency: 'GBP', rate: 5, from_account: 'bank', notes: 'ATM withdrawal', revision: 1, voided_at: null }];
  const period = custodyPeriod(custodyLedger(data.entries, data.cash_transfers), '2026-11-24', '2026-11-24');
  const report = custodyReport(data, '2026-11-24', '2026-11-24', 'en');
  assert.equal(report.summary.rows[0][1], period.opening / 100);
  assert.equal(report.summary.rows[3][1], period.remaining / 100);
  const movements = report.tables[0].rows;
  assert.equal(movements.at(-1)![9], 500);
  assert.equal(movements.at(-1)![10], period.remaining / 100);
  assert.equal(movements.reduce((sum, row) => sum + Number(row[5]) - Number(row[7]), 0), (period.incoming - period.outgoing) / 100);
  assert.equal(report.tables[1].rows.length, 1);
  assert.throws(() => custodyReport(data, '2026-12-01', '2026-11-01', 'ar'), /Invalid date range/);
});
