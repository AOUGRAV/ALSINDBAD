'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Plus, ScanText, Trash2, X } from 'lucide-react';
import { currencies, minor, preparePurchaseInvoice, today, type Currency, type Dataset, type Entry, type Lang } from '@/lib/domain';
import { MoneyAmount, PoundEquivalent } from './money-amount';
import { invoiceLineTotal, invoiceTotals, invoiceVatPercent, maxInvoiceItems, purchaseUnits, standardPurchaseUnit, type InvoiceVatPercent } from '@/lib/purchases';
import type { scanInvoice } from '@/lib/scan-invoice';
import { receiptAccept, receiptExtension } from '@/lib/receipt';
import { errorMessage, Field, translate, type PurchaseEditor, type RecordChange } from './forms';

type ItemFields = { id: number; name: string; nameEnglish: string; exportExcluded: boolean; quantity: string; unit: string; price: string };
type InvoiceScan = Awaited<ReturnType<typeof scanInvoice>>;
const emptyItem = (id: number): ItemFields => ({ id, name: '', nameEnglish: '', exportExcluded: false, quantity: '1', unit: 'كرتون', price: '' });

export function PurchaseEditorDialog({ editor, data, lang, close, save }: {
  editor: PurchaseEditor; data: Dataset; lang: Lang; close: () => void; save: (change: RecordChange) => Promise<void>;
}) {
  const t = translate(lang);
  const { original } = editor;
  const [items, setItems] = useState<ItemFields[]>(() => original?.invoice_items?.map((item, id) => ({
    id, name: item.name, nameEnglish: item.name_en ?? '', exportExcluded: item.export_excluded ?? false,
    quantity: String(item.quantity), unit: standardPurchaseUnit(item.unit) ?? item.unit, price: (item.unit_price / 100).toFixed(2),
  })) ?? [emptyItem(0)]);
  const nextId = useRef(items.length);
  const [party, setParty] = useState(original?.party ?? '');
  const [invoiceNumber, setInvoiceNumber] = useState(original?.invoice_number ?? '');
  const [date, setDate] = useState(original?.date ?? today());
  const [dateEdited, setDateEdited] = useState(false);
  const [currency, setCurrency] = useState<Currency>(original?.currency ?? 'SAR');
  const [currencyEdited, setCurrencyEdited] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<'full' | 'partial' | 'unpaid'>(
    original?.paid === 0 ? 'unpaid' : original && original.paid < original.amount ? 'partial' : 'full');
  const [paidOutside, setPaidOutside] = useState(original?.paid_outside_custody ?? false);
  const [vatPercent, setVatPercent] = useState<InvoiceVatPercent>(original?.invoice_vat_percent ?? invoiceVatPercent);
  const [paid, setPaid] = useState(String(original ? original.paid / 100 : 0));
  const [attachment, setAttachment] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scanStatus, setScanStatus] = useState('');
  const [scan, setScan] = useState<InvoiceScan | null>(null);
  const [progress, setProgress] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const identity = useRef<Pick<Entry, 'id' | 'created_at'> | null>(null);
  const invoiceItems = items.map(item => ({ name: item.name.trim(), name_en: item.nameEnglish.trim(), export_excluded: item.exportExcluded,
    quantity: Number(item.quantity), unit: item.unit.trim(), unit_price: minor(item.price) }));
  const totals = invoiceTotals(invoiceItems, vatPercent);
  const blocked = busy || reading;
  const canImportItems = !original && items.length === 1 && !items[0].name && !items[0].price && items[0].quantity === '1';
  const scanFields = scan?.fields;

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { node?.close(); };
  }, []);

  function updateItem(id: number, field: keyof Omit<ItemFields, 'id' | 'exportExcluded'>, value: string) {
    setItems(rows => rows.map(item => item.id === id ? { ...item, [field]: value,
      ...(field === 'name' && value !== item.name ? { nameEnglish: '' } : {}) } : item));
  }

  async function readInvoice() {
    if (!attachment || blocked) return;
    setScanStatus('');
    setScan(null);
    setProgress(0);
    setReading(true);
    try {
      const { scanInvoice, maxScannedPdfPages } = await import('@/lib/scan-invoice');
      const result = await scanInvoice(attachment, value => setProgress(previous => Math.max(previous, value)), true);
      if (!result.pagesRead) {
        setScanStatus(t(`القراءة التلقائية تدعم حتى ${maxScannedPdfPages} صفحة. أدخل البيانات يدويًا.`,
          `Automatic reading supports up to ${maxScannedPdfPages} pages. Enter the details manually.`));
      } else if (Object.values(result.fields).some(Boolean) || result.items.length || result.itemLimitReached) {
        setScan(result);
        fillInvoice(result);
      } else setScanStatus(t('تعذّرت قراءة بيانات الفاتورة. أدخلها يدويًا.', 'Could not read the invoice details. Enter them manually.'));
    } catch {
      setScanStatus(t('تعذّرت قراءة الملف. أدخل البيانات يدويًا.', 'Could not read the file. Enter the details manually.'));
    } finally { setReading(false); }
  }

  function fillInvoice(result: InvoiceScan) {
    const { fields, items: scannedItems } = result;
    if (fields.number && !invoiceNumber) setInvoiceNumber(fields.number);
    if (fields.supplier && !party) setParty(fields.supplier);
    if (fields.date && !original && !dateEdited) setDate(fields.date);
    if (fields.currency && !original && !currencyEdited) setCurrency(fields.currency);
    if (scannedItems.length && canImportItems) {
      setItems(scannedItems.map(item => ({
        id: nextId.current++, name: item.name, nameEnglish: '', exportExcluded: false,
        quantity: String(item.quantity), unit: standardPurchaseUnit(item.unit) ?? '', price: (item.unit_price / 100).toFixed(2),
      })));
    }
    if (fields.number || fields.supplier || fields.date || fields.currency || scannedItems.length) {
      setScanStatus(t('راجع البيانات المعبّأة وعدّلها قبل الحفظ.', 'Review and edit the filled fields before saving.'));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '').trim();
    setBusy(true);
    setError('');
    try {
      identity.current ??= original ? { id: original.id, created_at: original.created_at } :
        { id: crypto.randomUUID(), created_at: new Date().toISOString() };
      const number = invoiceNumber.trim();
      const entry = preparePurchaseInvoice({
        ...identity.current, party, date, invoice_number: number, invoice_items: invoiceItems, currency,
        notes: value('notes'),
        invoice_vat_percent: vatPercent,
        category: original?.category ?? t('مشتريات', 'Purchases'),
        description: t('فاتورة شراء ', 'Purchase invoice ') + number,
        method: paymentStatus === 'unpaid' ? original?.method ?? 'cash' : value('method') as Entry['method'],
        rate: currency === 'SAR' ? 1 : Number(value('rate')),
        paid: paymentStatus === 'unpaid' ? 0 : paymentStatus === 'partial' ? minor(value('paid')) : undefined,
        paid_outside_custody: paymentStatus !== 'unpaid' && paidOutside,
      }, data, original);
      if (attachment) receiptExtension(attachment);
      await save({ type: 'entry', value: entry, original, receipt: attachment ?? undefined,
        reason: original ? t('تعديل فاتورة مشتريات', 'Edited purchase invoice') : '' });
      close();
    } catch (problem) {
      setError(problem && typeof problem === 'object' && 'issues' in problem && Array.isArray(problem.issues)
        ? String(problem.issues[0]?.message) : errorMessage(problem));
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="editor purchase-editor" aria-labelledby="purchase-title" onCancel={event => { event.preventDefault(); if (!blocked) close(); }}>
    <header className="dialog-head">
      <h2 id="purchase-title">{original ? t('تعديل فاتورة شراء', 'Edit purchase invoice') : t('فاتورة شراء جديدة', 'New purchase invoice')}</h2>
      <button className="icon-btn" type="button" aria-label={t('إغلاق', 'Close')} onClick={close} disabled={blocked}><X size={19} /></button>
    </header>
    <form onSubmit={submit}>
      <fieldset className="purchase-fields" disabled={blocked}>
        <div className="receipt-scan">
          <Field title={original?.receipt_path ? t('استبدال مرفق الفاتورة', 'Replace invoice attachment') : t('مرفق الفاتورة (صورة أو PDF)', 'Invoice attachment (image or PDF)')} wide>
            <input type="file" accept={receiptAccept} onChange={event => {
              setAttachment(event.target.files?.[0] ?? null);
              setScanStatus('');
              setScan(null);
            }} />
          </Field>
          {attachment && <button type="button" className="btn secondary" onClick={readInvoice}><ScanText size={16} />{reading ? t('جارٍ القراءة…', 'Reading…') : t('قراءة بيانات الفاتورة', 'Read invoice details')}</button>}
          {reading && <progress value={progress} max={100} aria-label={t('تقدّم قراءة الفاتورة', 'Invoice reading progress')} />}
          {scan && <div className="scan-result">
            {scan.fields.total && <p>{t('إجمالي المرفق', 'Attachment total')} {scan.fields.currency
                ? <MoneyAmount amount={minor(scan.fields.total)} currency={scan.fields.currency} lang={lang} />
                : <bdi>{scan.fields.total}</bdi>}</p>}
            {scan.itemLimitReached && <p role="alert">{t(`عدد الأصناف يتجاوز الحد المتاح للفاتورة (${maxInvoiceItems}).`,
              `The product count exceeds the invoice limit (${maxInvoiceItems}).`)}</p>}
            {scan.fields.total && totals && (!scan.fields.currency || scan.fields.currency === currency) && minor(scan.fields.total) !== totals.total &&
              <p role="alert">{t('إجمالي الأصناف يختلف عن المبلغ المقروء. تحقق من الأصناف والكميات والأسعار والضريبة.',
                'The calculated total differs from the scanned amount. Check the products, quantities, prices and VAT.')}</p>}
            {!scan.fields.date && !dateEdited && !original && <p>{t('تحقق من تاريخ الفاتورة.', 'Check the invoice date.')}</p>}
            {!scan.itemLimitReached && <p>{scan.items.length ? t('عدد الأصناف المقروءة ', 'Products read ') + scan.items.length : t('أدخل الأصناف يدويًا.', 'Enter the products manually.')}</p>}
          </div>}
          {scanStatus && <p role="status">{scanStatus}</p>}
        </div>
        <div className="form-grid">
          <Field title={t('اشتريت من', 'Purchased from')} wide><input value={party} onChange={event => setParty(event.target.value)} placeholder={t('شركة، محل أو شخص', 'Company, shop, or person')} maxLength={120} required /></Field>
          <Field title={t('رقم الفاتورة', 'Invoice number')}><input value={invoiceNumber} onChange={event => setInvoiceNumber(event.target.value)} maxLength={80} required /></Field>
          <Field title={t('تاريخ الفاتورة', 'Invoice date')}><input type="date" value={date} onChange={event => { setDate(event.target.value); setDateEdited(true); }} required /></Field>
          <Field title={t('الضريبة', 'VAT')}><select aria-label={t('الضريبة', 'VAT')} value={vatPercent} onChange={event => setVatPercent(Number(event.target.value) as InvoiceVatPercent)}>
            <option value={invoiceVatPercent}>{t('ضريبة 15٪', '15% VAT')}</option>
            <option value={0}>{t('بدون ضريبة', 'No VAT')}</option>
          </select></Field>
          <Field title={t('حالة السداد', 'Payment status')}><select aria-label={t('حالة السداد', 'Payment status')} value={paymentStatus} onChange={event => setPaymentStatus(event.target.value as typeof paymentStatus)}>
            <option value="full">{t('مدفوعة بالكامل', 'Paid in full')}</option>
            <option value="partial">{t('مدفوعة جزئيًا', 'Partially paid')}</option>
            <option value="unpaid">{t('لم تُسدد بعد', 'Unpaid')}</option>
          </select></Field>
          {paymentStatus !== 'unpaid' && <Field title={t('مصدر الدفع', 'Payment source')}><select aria-label={t('مصدر الدفع', 'Payment source')} value={paidOutside ? 'external' : 'custody'} onChange={event => setPaidOutside(event.target.value === 'external')}>
            <option value="custody">{t('من العهدة', 'Custody funds')}</option>
            <option value="external">{t('من خارج العهدة', 'Paid outside custody')}</option>
          </select></Field>}
          {paymentStatus === 'partial' && <Field title={t('المبلغ المدفوع', 'Amount paid')} wide><input name="paid" type="number" inputMode="decimal" min="0"
            max={totals ? totals.total / 100 : undefined} step="0.01" value={paid} onChange={event => setPaid(event.target.value)} required />
            {currency === 'SAR' && paid && <PoundEquivalent amount={minor(paid)} lang={lang} />}
          </Field>}
          {paymentStatus !== 'unpaid' && <Field title={t('طريقة الدفع', 'Payment method')}><select name="method" defaultValue={original?.method ?? 'cash'}>
            <option value="cash">{t('نقدي', 'Cash')}</option><option value="bank">{t('تحويل بنكي', 'Bank transfer')}</option><option value="card">{t('بطاقة', 'Card')}</option>
          </select></Field>}
          <Field title={t('العملة', 'Currency')}><select value={currency} onChange={event => { setCurrency(event.target.value as Currency); setCurrencyEdited(true); }}>
            {currencies.map(code => <option key={code} value={code}>{code === 'SAR' ? t('ريال سعودي', 'Saudi riyal') : code}</option>)}
          </select></Field>
          {currency !== 'SAR' && <Field title={t('سعر صرف 1', 'SAR per 1') + ' ' + currency + (lang === 'ar' ? ' بالريال' : '')} wide>
            <input key={currency} name="rate" type="number" inputMode="decimal" min="0.000001" max="10000" step="0.000001"
              defaultValue={original?.currency === currency ? original.rate : undefined} required />
          </Field>}
        </div>
        <div className="purchase-items-head">
          <h3>{t('المنتجات', 'Products')}</h3>
          <button type="button" className="btn secondary" disabled={items.length >= maxInvoiceItems} onClick={() => {
            const item = emptyItem(nextId.current++);
            setItems(rows => [...rows, item]);
          }}><Plus size={16} />{t('إضافة منتج', 'Add product')}</button>
        </div>
        <div className="purchase-items">
          {items.map((item, index) => {
            const total = invoiceLineTotal(invoiceItems[index]);
            return <section className="purchase-item" key={item.id} aria-label={t('منتج ', 'Product ') + (index + 1)}>
              <div className="purchase-item-top">
                <Field title={t('اسم المنتج', 'Product name')}><input value={item.name} onChange={event => updateItem(item.id, 'name', event.target.value)} maxLength={140} required /></Field>
                {items.length > 1 && <button className="icon-btn debt-delete" type="button" aria-label={t('حذف المنتج ', 'Remove product ') + (index + 1)}
                  onClick={() => setItems(rows => rows.filter(row => row.id !== item.id))}><Trash2 size={17} /></button>}
              </div>
              <details className="product-export-details">
                <summary>{t('بيانات كشف الحاوية', 'Container statement details')}{item.exportExcluded && <span className="tag">{t('مستبعد من الكشف', 'Excluded from statement')}</span>}</summary>
                <Field title={t('اسم المنتج بالإنجليزي (اختياري)', 'English product name (optional)')}><input dir="ltr" value={item.nameEnglish}
                  aria-label={t('اسم المنتج بالإنجليزي (اختياري)', 'English product name (optional)')}
                  onChange={event => updateItem(item.id, 'nameEnglish', event.target.value)} maxLength={180} /></Field>
                <label className="check-field"><input type="checkbox" checked={!item.exportExcluded}
                  onChange={event => { const include = event.target.checked; setItems(rows => rows.map(row => row.id === item.id ? { ...row, exportExcluded: !include } : row)); }} />{t('إظهار المنتج في كشف الحاوية', 'Include product in container statement')}</label>
              </details>
              <div className="purchase-item-amounts">
                <Field title={t('الكمية', 'Quantity')}><input type="number" inputMode="decimal" min="0.001" max="100000000" step="0.001"
                  value={item.quantity} onChange={event => updateItem(item.id, 'quantity', event.target.value)} required /></Field>
                <Field title={t('الوحدة', 'Unit')}><select value={item.unit} onChange={event => updateItem(item.id, 'unit', event.target.value)} required>
                  <option value="" disabled>{t('اختر الوحدة', 'Choose a unit')}</option>
                  {item.unit && !standardPurchaseUnit(item.unit) && <option value={item.unit} disabled>{item.unit}</option>}
                  {purchaseUnits.map(unit => <option key={unit.value} value={unit.value}>{t(unit.value, unit.english)}</option>)}
                </select></Field>
                <Field title={vatPercent ? t('سعر الوحدة قبل الضريبة', 'Unit price before VAT') : t('سعر الوحدة', 'Unit price')}><input type="number" inputMode="decimal" min="0" max="1000000000" step="0.01"
                  value={item.price} onChange={event => updateItem(item.id, 'price', event.target.value)} required />
                  {currency === 'SAR' && item.price && <PoundEquivalent amount={invoiceItems[index].unit_price} lang={lang} />}
                </Field>
              </div>
              <div className="purchase-item-total"><span>{t('مجموع المنتج', 'Line total')}</span><MoneyAmount amount={total} currency={currency} lang={lang} /></div>
            </section>;
          })}
        </div>
        <div className="purchase-totals" aria-live="polite">
          {vatPercent > 0 && <div><span>{t('قبل الضريبة', 'Subtotal before VAT')}</span><MoneyAmount amount={totals?.subtotal ?? null} currency={currency} lang={lang} /></div>}
          <div><span>{vatPercent ? <>{t('الضريبة', 'VAT')} <bdi>{vatPercent}%</bdi></> : t('بدون ضريبة', 'No VAT')}</span><MoneyAmount amount={totals?.vat ?? null} currency={currency} lang={lang} /></div>
          <div><strong>{vatPercent ? t('الإجمالي شامل الضريبة', 'Total including VAT') : t('الإجمالي', 'Total')}</strong><strong><MoneyAmount amount={totals?.total ?? null} currency={currency} lang={lang} /></strong></div>
        </div>
        {scanFields?.total && totals && items.every(item => item.name.trim() && item.price) &&
          (!scanFields.currency || scanFields.currency === currency) && totals.total !== minor(scanFields.total) &&
          <p className="muted">{t('الإجمالي المحسوب يختلف عن إجمالي المرفق.', 'The calculated total differs from the attachment total.')}</p>}
        <Field title={t('ملاحظات (اختياري)', 'Notes (optional)')} wide>
          <textarea name="notes" aria-label={t('ملاحظات (اختياري)', 'Notes (optional)')} defaultValue={original?.notes ?? ''} maxLength={2000} rows={3} />
        </Field>
      </fieldset>
      {error && <p className="error-box" role="alert">{error}</p>}
      <footer className="dialog-actions">
        <button type="button" className="btn secondary" disabled={blocked} onClick={close}>{t('رجوع', 'Back')}</button>
        <button className="btn primary" type="submit" disabled={blocked}><Check size={17} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ الفاتورة', 'Save invoice')}</button>
      </footer>
    </form>
  </dialog>;
}
