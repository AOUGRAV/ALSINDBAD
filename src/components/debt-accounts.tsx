'use client';

import { useState, type FormEvent } from 'react';
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Check, Download, Pencil, Trash2 } from 'lucide-react';
import { debtAccounts, debtAccountKey, movementDirection, type MovementDirection } from '@/lib/debt-accounts';
import { debtPrincipal, debtSide, type AccountNote, type DebtDirection, type Entry, type Lang } from '@/lib/domain';
import { MoneyAmount } from './money-amount';
import { Field, errorMessage, translate, type Editor, type RecordChange } from './forms';
import { Empty } from './views';
import { accountStatementReport } from '@/lib/detail-reports';

type Account = ReturnType<typeof debtAccounts>[number];

function AccountBalance({ account, lang }: { account: Account; lang: Lang }) {
  const t = translate(lang);
  const balances = [...account.balances.values()].filter(balance => balance.amount !== 0);
  const multipleScopes = new Set(balances.map(balance => balance.scope)).size > 1;
  if (!balances.length) return <span className="tag">{t('الرصيد صفر', 'Zero balance')}</span>;
  return <div className="account-balances">{balances.map(balance => <div className="split-line" key={balance.currency + balance.scope}>
    <span>{balance.amount > 0 ? t('لنا', 'Owed to us') : t('علينا', 'We owe')}
      {multipleScopes && <> · {balance.scope === 'personal' ? t('شخصي', 'Personal') : t('تجاري', 'Business')}</>}</span>
    <strong><MoneyAmount amount={Math.abs(balance.amount)} currency={balance.currency} lang={lang} /></strong>
  </div>)}</div>;
}

function AccountActions({ row, account, lang, edit, onReceipt }: {
  row: Entry; account: Account; lang: Lang; edit: (editor: Editor) => void; onReceipt: (path: string) => void;
}) {
  const t = translate(lang);
  const debt = row.settles_id ? account.entries.find(entry => entry.id === row.settles_id) : undefined;
  const purchase = row.kind === 'purchase';
  const hasPayments = !debt && account.entries.some(entry => entry.settles_id === row.id);
  const target: Editor = debt ? { type: 'settlement', debt, original: row }
    : purchase ? { type: row.invoice_items ? 'purchase' : 'entry', original: row } : { type: 'debt', original: row };
  return <div className="actions account-row-actions">
    {row.receipt_path && <button className="icon-btn" aria-label={t('تنزيل المرفق', 'Download attachment')} onClick={() => onReceipt(row.receipt_path!)}><Download size={16} /></button>}
    <button className="btn secondary" data-write onClick={() => edit(target)}><Pencil size={15} />{t('تعديل', 'Edit')}</button>
    {!purchase && <button className="btn secondary debt-delete" data-write disabled={hasPayments}
      onClick={() => edit({ type: 'void', original: row, debtItem: debt ? 'payment' : 'debt' })}><Trash2 size={15} />{t('حذف', 'Delete')}</button>}
    {!purchase && hasPayments && <small data-write>{t('احذف الدفعات أولًا.', 'Delete the payments first.')}</small>}
  </div>;
}

function AccountNotes({ partyKey, note, lang, save }: {
  partyKey: string; note?: AccountNote; lang: Lang; save: (change: RecordChange) => Promise<void>;
}) {
  const t = translate(lang);
  const [value, setValue] = useState(note?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await save({ type: 'account-note', value: { party_key: partyKey, notes: value.trim() }, expected: note?.revision ?? 0 });
      setSaved(true);
    } catch (problem) { setError(errorMessage(problem)); }
    finally { setBusy(false); }
  }
  return <form className="account-notes" onSubmit={submit}>
    <Field title={t('ملاحظات الحساب (اختياري)', 'Account notes (optional)')} wide>
      <textarea aria-label={t('ملاحظات الحساب (اختياري)', 'Account notes (optional)')} value={value} maxLength={2000} rows={3} disabled={busy} onChange={event => { setValue(event.target.value); setSaved(false); }} />
    </Field>
    <button className="btn secondary" disabled={busy || saved || value.trim() === (note?.notes ?? '')}><Check size={16} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ الملاحظات', 'Save notes')}</button>
    {saved && <p role="status">{t('تم حفظ الملاحظات.', 'Notes saved.')}</p>}
    {error && <p className="error-box" role="alert">{error}</p>}
  </form>;
}

export function DebtAccounts({ entries, notes = [], save, lang, selected, select, edit, onReceipt, readOnly }: {
  entries: Entry[]; lang: Lang; selected: string | null; select: (key: string | null) => void;
  notes?: AccountNote[]; save: (change: RecordChange) => Promise<void>; readOnly?: boolean;
  edit: (editor: Editor) => void; onReceipt: (path: string) => void;
}) {
  const t = translate(lang);
  const [side, setSide] = useState<'all' | DebtDirection>('all');
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<{ account: string; message: string } | null>(null);
  const accounts = debtAccounts(entries);
  const account = accounts.find(item => item.key === selected);

  if (!account) {
    const filters = [['all', t('الكل', 'All')], ['receivable', t('لنا', 'Owed to us')], ['payable', t('علينا', 'We owe')]] as const;
    const visible = accounts.filter(item => item.key.includes(debtAccountKey(query)) && (side === 'all' ||
      [...item.balances.values()].some(balance => side === 'receivable' ? balance.amount > 0 : balance.amount < 0)));
    return <>
      <section className="panel filters debt-filters">
        <div className="debt-filter-options" role="group" aria-label={t('فلترة الحسابات', 'Filter accounts')}>
          {filters.map(([value, label]) => <button key={value} className="btn secondary" aria-pressed={side === value} onClick={() => setSide(value)}>{label}</button>)}
        </div>
        <label className="field"><span>{t('بحث بالاسم', 'Search by name')}</span><input value={query} onChange={event => setQuery(event.target.value)} /></label>
      </section>
      {!visible.length && <section className="panel"><Empty>{t('لا توجد حسابات.', 'No accounts.')}</Empty></section>}
      <div className="cards">{visible.map(item => <article className="panel record-card" key={item.key}>
        <h2>{item.name}</h2>
        <AccountBalance account={item} lang={lang} />
        <button className="btn secondary" onClick={() => select(item.key)}>{t('عرض الحساب', 'Open account')}</button>
      </article>)}</div>
    </>;
  }

  const buckets = [...account.balances.values()];
  const note = notes.find(note => note.party_key === account.key);
  const currency = new Set(buckets.map(bucket => bucket.currency)).size === 1 ? buckets[0].currency : undefined;
  const scope = new Set(buckets.map(bucket => bucket.scope)).size === 1 ? buckets[0].scope : undefined;
  const movement = (direction: MovementDirection) => edit({ type: 'movement', party: account.name, direction, currency, scope });
  const groups = new Map<string, Entry[]>();
  for (const row of account.entries) {
    const key = row.debt_movement_id ? [row.debt_movement_id, row.date, row.currency, row.scope, row.opening, movementDirection(row)].join('/') : row.id;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  const movements = [...groups].map(([key, rows]) => {
    const first = rows[0];
    const inbound = movementDirection(first) === 'take';
    const label = first.kind === 'purchase' ? t('فاتورة آجلة', 'Purchase on credit') : first.opening
      ? (inbound ? t('رصيد افتتاحي علينا', 'Opening payable') : t('رصيد افتتاحي لنا', 'Opening receivable'))
      : inbound ? t('أخذت منه', 'Received') : t('أعطيته', 'Paid');
    const amount = rows.reduce((sum, row) => sum + (row.kind === 'purchase' ? debtPrincipal(row) : row.amount), 0);
    return { key, rows, first, label, amount, date: first.date, created_at: first.created_at, scope: first.scope, currency: first.currency,
      description: first.description, notes: first.notes, kind: first.kind, opening: first.opening };
  });

  async function downloadStatement(name: string, key: string) {
    if (exporting) return;
    setExportError(null);
    setExporting(true);
    try {
      const { downloadReportPdf } = await import('@/lib/download-report');
      await downloadReportPdf(accountStatementReport(name, buckets, movements, note?.notes, lang), 'portrait');
    } catch (problem) {
      setExportError({ account: key, message: errorMessage(problem) });
    } finally { setExporting(false); }
  }

  return <section className="panel record-card shipment-detail no-print">
    <button className="btn secondary" onClick={() => select(null)}><ArrowLeft className="shipment-back" size={15} />{t('كل الحسابات', 'All accounts')}</button>
    <h2>{account.name}</h2>
    <AccountBalance account={account} lang={lang} />
    {readOnly ? note?.notes && <p className="record-note">{note.notes}</p>
      : <AccountNotes key={account.key + '/' + (note?.revision ?? 0)} partyKey={account.key} note={note} lang={lang} save={save} />}
    <div className="actions">
      <button className="btn primary" data-write onClick={() => movement('take')}><ArrowDownLeft size={16} />{t('أخذت منه', 'Received')}</button>
      <button className="btn secondary" data-write onClick={() => movement('give')}><ArrowUpRight size={16} />{t('أعطيته', 'Paid')}</button>
      <button className="btn secondary" disabled={exporting} onClick={() => downloadStatement(account.name, account.key)}>
        <Download size={16} />{exporting ? t('جارٍ تجهيز الكشف…', 'Preparing statement…') : t('كشف حساب PDF', 'Account statement PDF')}
      </button>
    </div>
    {exportError?.account === account.key && <p className="error-box" role="alert">{exportError.message}</p>}
    <div className="manifest-picker">
      <h3>{t('حركات الحساب', 'Account movements')}</h3>
      {movements.map(({ key, rows, first, label, amount }) => {
        const targets = [...new Set(rows.flatMap(row => row.settles_id ? [row.settles_id] : []))];
        const linked = targets.length === 1 && rows.every(row => row.settles_id) ? account.entries.find(row => row.id === targets[0]) : undefined;
        return <article className="purchase-item account-movement" key={key}>
          <div className="manifest-invoice-head"><div><strong>{label}</strong><small><bdi>{first.date}</bdi> · {first.scope === 'personal' ? t('شخصي', 'Personal') : t('تجاري', 'Business')}</small></div>
            <strong><MoneyAmount amount={amount} currency={first.currency} lang={lang} /></strong></div>
          {first.description !== label && <p>{first.description}</p>}
          {first.notes && <p className="record-note">{first.notes}</p>}
          {linked && <p className="record-note">{t('مقابل دين', 'Applied to debt')} · <bdi>{linked.date}</bdi> · <MoneyAmount amount={debtPrincipal(linked)} currency={linked.currency} lang={lang} /></p>}
          {rows.every(row => row.custody_excluded) && <span className="tag">{t('مستبعدة من العهدة', 'Excluded from custody')}</span>}
          {targets.length > 0 && <div className="actions" data-write><button className="btn secondary" onClick={() => edit({ type: 'payment-target', rows })}>
            {t('تعديل ربط الدفعة', 'Change payment allocation')}
          </button></div>}
          {rows.length === 1 ? <AccountActions row={first} account={account} lang={lang} edit={edit} onReceipt={onReceipt} /> :
            <details className="detail"><summary>{t('تفاصيل توزيع المبلغ', 'Allocation details')}</summary>
              {rows.map(row => <div className="split-line account-part" key={row.id}>
                <span>{row.settles_id ? t('تسوية دين', 'Debt payment') : t('دين جديد', 'New debt')} <MoneyAmount amount={row.amount} currency={row.currency} lang={lang} /></span>
                <AccountActions row={row} account={account} lang={lang} edit={edit} onReceipt={onReceipt} />
              </div>)}
            </details>}
        </article>;
      })}
      {account.open.length > 0 && <details className="detail">
        <summary>{t('الديون المفتوحة', 'Open debts')}</summary>
        {account.open.map(({ entry, amount }) => <div className="split-line account-part" key={entry.id}>
          <span>{entry.description} · <bdi>{entry.date}</bdi> · <MoneyAmount amount={amount} currency={entry.currency} lang={lang} /></span>
          <button className="btn secondary" data-write onClick={() => edit({ type: 'settlement', debt: entry })}>
            {debtSide(entry) === 'payable' ? t('سداد هذا الدين', 'Pay this debt') : t('تحصيل هذا الدين', 'Collect this debt')}
          </button>
        </div>)}
      </details>}
    </div>
  </section>;
}
