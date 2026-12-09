'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Ban, Check, Download, Pencil, Plus, X } from 'lucide-react';
import { custodyFundBalance } from '@/lib/custody';
import { personCustodyReport } from '@/lib/detail-reports';
import type { CustodyFund, Dataset, Lang } from '@/lib/domain';
import { Field, errorMessage, translate, type Editor, type RecordChange } from './forms';
import { MoneyAmount } from './money-amount';
import { Empty } from './views';

export function PersonCustody({ data, lang, selected, select, edit, onReceipt }: {
  data: Dataset; lang: Lang; selected: string | null; select: (id: string | null) => void;
  edit: (next: Editor) => void; onReceipt: (path: string) => void;
}) {
  const t = translate(lang);
  const [exporting, setExporting] = useState<'excel' | 'pdf' | null>(null);
  const [exportError, setExportError] = useState<{ id: string; message: string } | null>(null);
  const funds = data.custody_funds ?? [];
  const fund = funds.find(row => row.id === selected);
  if (!fund) return !funds.length ? <section className="panel"><Empty>{t('لا توجد عهد لدى أشخاص.', 'There are no funds held by others.')}</Empty></section> :
    <div className="cards">{funds.map(row => <article className="panel record-card" key={row.id}>
      <h2>{row.person}</h2>
      <p>{row.purpose}</p>
      <div className="split-line"><span>{t('المتبقي', 'Remaining')}</span><strong><MoneyAmount amount={custodyFundBalance(data.entries, row.id).remaining} lang={lang} /></strong></div>
      <button className="btn secondary" onClick={() => select(row.id)}>{t('عرض العهدة', 'Open custody fund')}</button>
    </article>)}</div>;

  const { rows, received, spent, remaining } = custodyFundBalance(data.entries, fund.id);
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
  const metrics = [[t('إجمالي المستلم', 'Total received'), received], [t('إجمالي المصروف', 'Total spent'), spent], [t('المتبقي', 'Remaining'), remaining]] as const;

  async function exportFund(target: CustodyFund, format: 'excel' | 'pdf') {
    if (exporting) return;
    setExporting(format);
    setExportError(null);
    try {
      const report = personCustodyReport(data.entries, target, lang, format);
      const { downloadReportExcel, downloadReportPdf } = await import('@/lib/download-report');
      await (format === 'excel' ? downloadReportExcel(report) : downloadReportPdf(report, 'portrait'));
    } catch (problem) { setExportError({ id: target.id, message: errorMessage(problem) }); }
    finally { setExporting(null); }
  }

  return <section className="panel record-card shipment-detail">
    <button className="btn secondary" onClick={() => select(null)}><ArrowLeft className="shipment-back" size={15} />{t('كل العهد', 'All custody funds')}</button>
    <div><h2>{fund.person}</h2><p>{fund.purpose}</p></div>
    <div className="actions" data-write>
      <button className="btn primary" onClick={() => edit({ type: 'entry', kind: 'funding', fundingOnly: true, custodyFundId: fund.id })}>
        <Plus size={16} />{t('تسجيل استلام', 'Record receipt of funds')}
      </button>
      <button className="btn secondary" onClick={() => edit({ type: 'entry', kind: 'expense', expenseOnly: true, custodyFundId: fund.id })}>
        <Plus size={16} />{t('تسجيل مصروف', 'Record expense')}
      </button>
      <button className="btn secondary" onClick={() => edit({ type: 'custody-fund', original: fund })}><Pencil size={15} />{t('تعديل العهدة', 'Edit custody fund')}</button>
    </div>
    <div className="metric-grid custody-metrics">{metrics.map(([label, value], index) => <article className={'metric' + (index === 2 ? ' metric-feature' : '')} key={label}>
      <div className="metric-top"><span>{label}</span></div>
      <div className="metric-value"><MoneyAmount amount={value} lang={lang} /></div>
    </article>)}</div>
    <div className="actions" aria-label={t('تصدير كشف العهدة', 'Export custody statement')} role="group">
      <button className="btn secondary" disabled={Boolean(exporting)} onClick={() => exportFund(fund, 'excel')}><Download size={16} />
        {exporting === 'excel' ? t('جارٍ تجهيز Excel…', 'Preparing Excel…') : t('تصدير Excel', 'Export Excel')}</button>
      <button className="btn secondary" disabled={Boolean(exporting)} onClick={() => exportFund(fund, 'pdf')}><Download size={16} />
        {exporting === 'pdf' ? t('جارٍ تجهيز PDF…', 'Preparing PDF…') : t('تصدير PDF', 'Export PDF')}</button>
    </div>
    {exportError?.id === fund.id && <p role="alert" className="error-box">{exportError.message}</p>}
    <h3>{t('حركات العهدة', 'Fund movements')}</h3>
    {!rows.length && <Empty>{t('لا توجد حركات لهذه العهدة.', 'This fund has no movements.')}</Empty>}
    <div className="custody-list">{rows.map(row => <article className="custody-row custody-transfer" key={row.id}>
      <div>
        <strong>{row.description}</strong>
        <small><bdi>{row.date}</bdi> · {row.kind === 'funding' ? t('استلام', 'Received') : t('مصروف', 'Expense')}{row.party && <> · {row.party}</>}</small>
        {row.notes && <p className="record-note">{row.notes}</p>}
      </div>
      <MoneyAmount amount={row.kind === 'expense' ? -row.paid : row.paid} currency={row.currency} lang={lang} />
      <div className="actions custody-row-actions">
        {row.receipt_path && <button className="icon-btn" aria-label={t('تنزيل المرفق', 'Download attachment')} onClick={() => onReceipt(row.receipt_path!)}><Download size={16} /></button>}
        {row.revision > 1 && <button className="btn secondary" onClick={() => edit({ type: 'history', original: row })}>{t('سجل التغييرات', 'Change history')}</button>}
        <button className="btn secondary" data-write onClick={() => edit({ type: 'entry', original: row })}><Pencil size={16} />{t('تعديل', 'Edit')}</button>
        <button className="icon-btn" data-write aria-label={t('إلغاء الحركة', 'Void movement')} onClick={() => edit({ type: 'void', original: row })}><Ban size={16} /></button>
      </div>
    </article>)}</div>
  </section>;
}

export function CustodyFundEditor({ original, lang, close, save }: {
  original?: CustodyFund; lang: Lang; close: () => void; save: (change: RecordChange) => Promise<void>;
}) {
  const t = translate(lang);
  const dialog = useRef<HTMLDialogElement>(null);
  const identity = useRef<string | null>(original?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { node?.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const person = String(form.get('person') ?? '').trim();
    const purpose = String(form.get('purpose') ?? '').trim();
    if (!person || !purpose) { setError(t('اكتب اسم الشخص وغرض العهدة.', 'Enter the person and purpose.')); return; }
    setBusy(true);
    setError('');
    try {
      identity.current ??= crypto.randomUUID();
      await save({ type: 'custody-fund', value: { id: identity.current, person, purpose }, expected: original?.revision });
      close();
    } catch (problem) { setError(errorMessage(problem)); setBusy(false); }
  }

  return <dialog ref={dialog} className="editor" aria-labelledby="custody-fund-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header className="dialog-head">
      <h2 id="custody-fund-title">{original ? t('تعديل العهدة', 'Edit custody fund') : t('عهدة لدى شخص', 'Custody fund held by another person')}</h2>
      <button type="button" className="icon-btn" aria-label={t('إغلاق', 'Close')} disabled={busy} onClick={close}><X size={19} /></button>
    </header>
    <form onSubmit={submit}>
      <div className="form-grid">
        <Field title={t('اسم الشخص', 'Person')} wide><input name="person" defaultValue={original?.person} maxLength={120} disabled={busy} required /></Field>
        <Field title={t('غرض العهدة', 'Purpose')} wide><input name="purpose" defaultValue={original?.purpose} maxLength={160} disabled={busy} required /></Field>
      </div>
      {error && <p className="error-box" role="alert">{error}</p>}
      <footer className="dialog-actions">
        <button type="button" className="btn secondary" disabled={busy} onClick={close}>{t('رجوع', 'Back')}</button>
        <button className="btn primary" type="submit" disabled={busy}><Check size={17} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ العهدة', 'Save custody fund')}</button>
      </footer>
    </form>
  </dialog>;
}
