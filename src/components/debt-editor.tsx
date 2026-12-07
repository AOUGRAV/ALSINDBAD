'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { currencies, debtBalance, debtPrincipal, debtSide, minor, money, prepareDebtEntry, rateForSarTotal, today, toSar, type Currency, type Dataset, type Entry, type Lang } from '@/lib/domain';
import { MoneyAmount, PoundEquivalent } from './money-amount';
import { receiptAccept, receiptExtension } from '@/lib/receipt';
import { convertLinkedPayment, debtAccounts, movementDirection, planDebtMovement, settlementChoices, type MovementDirection } from '@/lib/debt-accounts';
import { poundsFromRiyals } from '@/lib/pounds';
import { Field, errorMessage, translate, type DebtEditor, type RecordChange } from './forms';

function debtChoiceLabel(entry: Entry, balance: number, lang: Lang) {
  const t = translate(lang);
  const principal = debtPrincipal(entry);
  const outstanding = balance < principal ? ` · ${t('المتبقي', 'Outstanding')} ${money(balance, entry.currency, lang)}` : '';
  return `${entry.description} · ${money(principal, entry.currency, lang)}${outstanding} · ${entry.date}`;
}

export function DebtEditorDialog({ editor, data, lang, close, save }: {
  editor: DebtEditor; data: Dataset; lang: Lang; close: () => void; save: (change: RecordChange) => Promise<void>;
}) {
  const t = translate(lang);
  const original = editor.original;
  const debt = editor.type === 'settlement' ? editor.debt : undefined;
  const movement = editor.type === 'movement' ? editor : undefined;
  const receivable = debt && debtSide(debt) === 'receivable';
  const balance = debt ? debtBalance(debt, data.entries.filter(row => row.id !== original?.id)) : 0;
  const payments = original && !debt ? data.entries.filter(row => !row.voided_at && row.settles_id === original.id) : [];
  const hasPayments = payments.length > 0;
  const paymentTitle = receivable ? t('استلام دفعة', 'Record money received') : t('سداد دفعة', 'Record payment sent');
  const title = movement ? t('إضافة حركة دين', 'Add debt movement') : original ? (debt ? t('تعديل الدفعة', 'Edit payment') : t('تعديل الدين', 'Edit debt')) : debt ? paymentTitle : t('إضافة دين', 'Add debt');
  const defaultDate = original?.date ?? today();
  const originalSar = original ? toSar(original.amount, original.rate) : null;
  const [currency, setCurrency] = useState<Currency>(original?.currency ?? debt?.currency ?? movement?.currency ?? 'SAR');
  const [enteredParty, setEnteredParty] = useState(original?.party ?? '');
  const party = movement?.party ?? enteredParty;
  const [direction, setDirection] = useState<MovementDirection>(movement?.direction ?? 'take');
  const [targetId, setTargetId] = useState('');
  const [scope, setScope] = useState<Entry['scope']>(original?.scope ?? movement?.scope ?? 'business');
  const [date, setDate] = useState(defaultDate);
  const [opening, setOpening] = useState(original?.opening ?? false);
  const [separate, setSeparate] = useState(false);
  const [amount, setAmount] = useState(original ? (original.amount / 100).toFixed(2) : '');
  const [exchangeInput, setExchangeInput] = useState<'total' | 'rate'>(originalSar === 0 ? 'rate' : 'total');
  const [exchangeValue, setExchangeValue] = useState(() => {
    if (!original || original.currency === 'SAR' || originalSar === null) return '';
    return originalSar === 0 ? String(original.rate) : (originalSar / 100).toFixed(2);
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const identity = useRef<Pick<Entry, 'id' | 'created_at'> | null>(null);
  const principal = minor(amount);
  const canChooseDebt = movement && !opening && !separate;
  const payableChoices = canChooseDebt ? settlementChoices(data.entries, party, 'give', '9999-12-31') : [];
  const receivableChoices = canChooseDebt ? settlementChoices(data.entries, party, 'take', '9999-12-31') : [];
  const choices = [...payableChoices, ...receivableChoices];
  const selected = choices.find(({ entry }) => entry.id === targetId);
  const plan = movement && !targetId && party.trim() && date && principal > 0
    ? planDebtMovement(data.entries, { party, date, amount: principal, currency, scope, direction, separate, opening }) : null;
  const applied = plan ? principal - plan.remaining : 0;
  const enteringTotal = exchangeInput === 'total';
  const enteredTotal = minor(exchangeValue);
  const enteredRate = Number(exchangeValue);
  const directRate = enteredRate > 0 && enteredRate <= 10_000 &&
    Math.round(enteredRate * 1_000_000) / 1_000_000 === enteredRate ? enteredRate : null;
  const sameQuote = original && original.currency === currency && principal === original.amount && enteredTotal === originalSar;
  const impliedRate = sameQuote ? original.rate : rateForSarTotal(principal, enteredTotal);
  const rate = currency === 'SAR' ? 1 : enteringTotal ? impliedRate : directRate;
  const convertingPayments = hasPayments && original?.currency !== currency;
  const converted = convertingPayments && rate !== null ? payments.map(row => convertLinkedPayment(row, currency, rate)) : [];
  const convertedTotal = converted.reduce((sum, payment) => sum + (payment?.amount ?? 0), 0);
  const invalidConversion = convertingPayments && rate !== null && (converted.some(payment => !payment) || convertedTotal > principal);
  const sarTotal = rate !== null && Number.isSafeInteger(principal) && principal > 0 && principal <= 100_000_000_000
    ? toSar(principal, rate) : null;
  const roundedTotal = currency !== 'SAR' && enteringTotal && sarTotal !== null && enteredTotal !== sarTotal ? sarTotal : null;
  let exchangeHint: ReactNode = '';
  if (roundedTotal !== null) exchangeHint = <>{t('أقرب إجمالي يمكن حفظه', 'Nearest total that can be saved')} <MoneyAmount amount={roundedTotal} lang={lang} /></>;
  else if (sarTotal !== null) exchangeHint = enteringTotal ? t('سعر الصرف المحسوب', 'Calculated exchange rate') + ' ' + rate :
    <>{t('الإجمالي بالريال', 'Total in SAR')} <MoneyAmount amount={sarTotal} lang={lang} /></>;

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { node?.close(); };
  }, []);

  function changeCurrency(next: Currency) {
    setCurrency(next);
    setExchangeInput('total');
    setExchangeValue('');
    setError('');
  }

  function editCurrency(next: Currency) {
    if (next === original?.currency && original) {
      setAmount((original.amount / 100).toFixed(2));
      setCurrency(next);
      setExchangeInput('rate');
      setExchangeValue(String(original.rate));
      setError('');
      return;
    }
    changeCurrency(next);
    if (originalSar === null || originalSar <= 0) return;
    if (next === 'SAR') setAmount((originalSar / 100).toFixed(2));
    else {
      setExchangeValue((originalSar / 100).toFixed(2));
      if (next === 'GBP') {
        setAmount((poundsFromRiyals(originalSar) / 100).toFixed(2));
      }
    }
  }

  function selectDebt(id: string) {
    setTargetId(id);
    const target = choices.find(({ entry }) => entry.id === id)?.entry;
    if (target) {
      setDirection(debtSide(target) === 'payable' ? 'give' : 'take');
      setScope(target.scope);
      if (currency !== target.currency) changeCurrency(target.currency);
      if (target.currency !== 'SAR') {
        setExchangeInput('rate');
        setExchangeValue(String(target.rate));
      }
    }
  }

  function switchExchangeInput() {
    if (enteringTotal) {
      setExchangeInput('rate');
      setExchangeValue(rate !== null && roundedTotal === null ? String(rate) : '');
    } else {
      setExchangeInput('total');
      setExchangeValue(sarTotal === null ? '' : (sarTotal / 100).toFixed(2));
    }
    setError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '').trim();
    const debtDirection = original && !debt ? debtSide(original) : value('direction');
    if (!movement && !debt && debtDirection !== 'receivable' && debtDirection !== 'payable') {
      setError(t('اختر «لنا» أو «علينا».', 'Choose who owes the money.'));
      return;
    }
    if (rate === null || roundedTotal !== null) {
      setError(roundedTotal !== null
        ? t('اختر المبلغ المقرب أو أدخل سعر الصرف قبل الحفظ.', 'Accept the rounded amount or enter the exchange rate before saving.')
        : t('تحقق من المبلغ بالريال أو من سعر الصرف.', 'Check the SAR total or the exchange rate.'));
      return;
    }
    setError('');
    setBusy(true);
    try {
      identity.current ??= original ? { id: original.id, created_at: original.created_at } : { id: crypto.randomUUID(), created_at: new Date().toISOString() };
      const fields = {
        ...identity.current,
        date: value('date') || defaultDate,
        amount: principal,
        rate,
        method: value('method') as Entry['method'],
        description: value('note') || (movement ? (direction === 'take' ? t('أخذت منه', 'Received') : t('أعطيته', 'Paid')) :
          debt ? paymentTitle : debtDirection === 'receivable' ? t('دين لنا', 'Owed to us') : t('دين علينا', 'We owe')),
      };
      const attachment = form.get('receipt');
      const receipt = attachment instanceof File && attachment.size ? attachment : undefined;
      if (receipt) receiptExtension(receipt);
      if (movement && targetId) {
        if (!selected) throw new Error(t('اختر دينًا متاحًا للسداد.', 'Choose a debt available for settlement.'));
        const entry = prepareDebtEntry({ ...fields, debt: selected.entry }, data);
        await save({ type: 'entry', value: entry, reason: '', receipt });
      } else if (movement) {
        if (!plan || !Number.isSafeInteger(principal) || principal > 100_000_000_000) throw new Error(t('تحقق من الاسم والمبلغ والتاريخ.', 'Check the name, amount, and date.'));
        await save({ type: 'movement', value: { ...fields, party: party.trim(), direction, currency, scope, opening, separate,
          category: t('ديون', 'Debts') }, allocations: plan.allocations, receipt });
      } else {
        if (invalidConversion) throw new Error(t('تعذّر تحويل الدفعات ضمن مبلغ الدين. راجع المبلغ وسعر الصرف.', 'The converted payments do not fit this debt. Check the amount and exchange rate.'));
        const entry = prepareDebtEntry(debt ? { ...fields, debt } : {
          ...fields, direction: debtDirection === 'receivable' ? 'receivable' : 'payable',
          party, category: original?.category ?? t('ديون', 'Debts'), currency, scope, opening,
        }, data, original);
        entry.notes = original?.notes;
        await save({ type: 'entry', value: entry, receipt, original, reason: original ? t('تعديل من شاشة الديون', 'Edited from the debts screen') : '',
          currencyPayments: convertingPayments ? payments.map(({ id, revision }) => ({ id, revision })) : undefined });
      }
      close();
    } catch (problem) {
      setError(problem && typeof problem === 'object' && 'issues' in problem && Array.isArray(problem.issues)
        ? String(problem.issues[0]?.message) : errorMessage(problem));
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="editor debt-editor" aria-labelledby="debt-editor-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header className="dialog-head">
      <h2 id="debt-editor-title">{title}</h2>
      <button type="button" className="icon-btn" aria-label={t('إغلاق', 'Close')} onClick={close} disabled={busy}><X size={19} /></button>
    </header>
    <form onSubmit={submit}>
      <fieldset className="debt-editor-fields" disabled={busy}>
        <div className="form-grid">
          {debt ? <p className="field-wide form-note">{debt.party} · {t('المتاح لهذه الدفعة', 'Available for this payment')}: <MoneyAmount amount={balance} currency={debt.currency} lang={lang} /></p> : <>
            {movement ? <fieldset className="field-wide debt-direction">
              <legend>{t('الحركة', 'Movement')}</legend>
              <div className="debt-direction-options">
                <label className="debt-option"><input type="radio" name="movement" checked={direction === 'take'} onChange={() => { setDirection('take'); setTargetId(''); }} /><strong>{t('أخذت منه', 'Received')}</strong></label>
                <label className="debt-option"><input type="radio" name="movement" checked={direction === 'give'} onChange={() => { setDirection('give'); setTargetId(''); }} /><strong>{t('أعطيته', 'Paid')}</strong></label>
              </div>
            </fieldset> : original ? <p className="field-wide form-note">{debtSide(original) === 'receivable' ? t('دين لنا', 'Owed to us') : t('دين علينا', 'We owe')}</p> :
            <fieldset className="field-wide debt-direction">
              <legend>{t('نوع الدين', 'Debt direction')}</legend>
              <div className="debt-direction-options">
                <label className="debt-option">
                  <input type="radio" name="direction" value="receivable" required />
                  <strong>{t('دين لنا', 'Owed to us')}</strong>
                </label>
                <label className="debt-option">
                  <input type="radio" name="direction" value="payable" required />
                  <strong>{t('دين علينا', 'We owe')}</strong>
                </label>
              </div>
            </fieldset>}
            {movement?.party ? <p className="field-wide form-note"><strong>{movement.party}</strong></p> : <Field title={t('اسم الشخص أو الجهة', 'Person or company')} wide>
              <input name="party" value={party} onChange={event => { setEnteredParty(event.target.value); setTargetId(''); }}
                list={movement ? 'debt-people' : undefined} readOnly={hasPayments} maxLength={120} required />
              {movement && <datalist id="debt-people">{debtAccounts(data.entries).map(account => <option key={account.key} value={account.name} />)}</datalist>}
            </Field>}
          </>}
          {choices.length > 0 && <Field title={t('الدين المرتبط (اختياري)', 'Linked debt (optional)')} wide>
            <select value={targetId} onChange={event => selectDebt(event.target.value)}>
              <option value="">{t('توزيع تلقائي · الأقدم أولًا', 'Automatic allocation · oldest first')}</option>
              {payableChoices.length > 0 && <optgroup label={t('ديون علينا · سداد', 'We owe · Pay')}>
                {payableChoices.map(({ entry, balance }) => <option key={entry.id} value={entry.id}>{debtChoiceLabel(entry, balance, lang)}</option>)}
              </optgroup>}
              {receivableChoices.length > 0 && <optgroup label={t('ديون لنا · تحصيل', 'Owed to us · Collect')}>
                {receivableChoices.map(({ entry, balance }) => <option key={entry.id} value={entry.id}>{debtChoiceLabel(entry, balance, lang)}</option>)}
              </optgroup>}
            </select>
          </Field>}
          <Field title={debt ? t('مبلغ الدفعة', 'Payment amount') + ' (' + currency + ')' : t('المبلغ', 'Amount')} wide={Boolean(debt)}>
            <input name="amount" type="number" inputMode="decimal" min="0.01" max={debt ? balance / 100 : selected ? selected.balance / 100 : 1000000000} step="0.01" value={amount} onChange={event => setAmount(event.target.value)} required />
            {currency === 'SAR' && amount && <PoundEquivalent amount={principal} lang={lang} />}
          </Field>
          {!debt && <Field title={t('العملة', 'Currency')}>
            <select value={currency} disabled={Boolean(selected)} onChange={event => original ? editCurrency(event.target.value as Currency) : changeCurrency(event.target.value as Currency)}>
              {currencies.map(code => <option key={code} value={code}>{code === 'SAR' ? t('ريال سعودي', 'Saudi riyal') : code}</option>)}
            </select>
          </Field>}
          {movement && <Field title={t('التاريخ', 'Date')} wide><input name="date" type="date" min={selected?.entry.date} value={date} onChange={event => setDate(event.target.value)} required /></Field>}
          <Field title={t('طريقة الدفع', 'Payment method')}><select name="method" defaultValue={original?.method ?? 'cash'}>
            <option value="cash">{t('نقدًا', 'Cash')}</option><option value="bank">{t('تحويل بنكي', 'Bank transfer')}</option><option value="card">{t('بطاقة', 'Card')}</option>
          </select></Field>
          {currency !== 'SAR' && <div className="field-wide debt-exchange">
            <Field title={enteringTotal ? t('إجمالي المبلغ بالريال', 'Total in SAR') :
              t('سعر صرف 1', 'SAR per 1') + ' ' + currency + (lang === 'ar' ? ' بالريال' : '')}>
              <input type="number" inputMode="decimal" value={exchangeValue}
                min={enteringTotal ? '0.01' : '0.000001'} max={enteringTotal ? undefined : '10000'}
                step={enteringTotal ? '0.01' : '0.000001'}
                onChange={event => { setExchangeValue(event.target.value); setError(''); }} required />
              {enteringTotal && exchangeValue && <PoundEquivalent amount={enteredTotal} lang={lang} />}
            </Field>
            <div className="debt-exchange-options">
              <p className="muted" aria-live="polite" dir="auto">{exchangeHint}</p>
              {roundedTotal !== null && <button className="btn secondary" type="button" onClick={() => {
                setExchangeValue((roundedTotal / 100).toFixed(2));
                setError('');
              }}>{t('استخدم المبلغ المقرب', 'Use rounded total')}</button>}
              <button className="text-btn" type="button" onClick={switchExchangeInput}>{enteringTotal
                ? t('أدخل سعر الصرف بدلًا منه', 'Enter the exchange rate instead')
                : t('أدخل الإجمالي بالريال بدلًا منه', 'Enter the total in SAR instead')}</button>
            </div>
          </div>}
        </div>
        <details className="debt-more">
          <summary>{t('تفاصيل اختيارية', 'Optional details')}</summary>
          <div className="form-grid">
            {!movement && <Field title={t('التاريخ', 'Date')}><input name="date" type="date" defaultValue={defaultDate} /></Field>}
            {!debt && <Field title={t('النطاق', 'Scope')}><select name="scope" value={scope} onChange={event => setScope(event.target.value as Entry['scope'])} disabled={hasPayments || Boolean(selected)}>
              <option value="business">{t('تجاري', 'Business')}</option><option value="personal">{t('شخصي', 'Personal')}</option>
            </select></Field>}
            <Field title={t('ملاحظة', 'Note')} wide><input name="note" maxLength={500} defaultValue={original?.description} /></Field>
            <Field title={original?.receipt_path ? t('استبدال المستند', 'Replace document') : t('إرفاق مستند', 'Attach document')} wide><input name="receipt" type="file" accept={receiptAccept} /></Field>
            {movement && !opening && !selected && <label className="check-field field-wide"><input type="checkbox" checked={separate} onChange={event => setSeparate(event.target.checked)} />
              {t('دين مستقل عن الرصيد الحالي', 'Separate from the current balance')}
            </label>}
            {!debt && !selected && <label className="check-field field-wide"><input name="opening" type="checkbox" checked={opening} onChange={event => setOpening(event.target.checked)} />
              {t('دين قديم، بدون حركة جديدة في النقد', 'Existing debt with no new cash movement')}
            </label>}
          </div>
        </details>
        {selected && <p className="form-note">{t('المتبقي في الدين المختار', 'Outstanding on selected debt')} <MoneyAmount amount={selected.balance} currency={currency} lang={lang} /></p>}
        {convertingPayments && <div className="form-note">
          <p>{t('تتحوّل الدفعات المرتبطة إلى العملة الجديدة مع الحفاظ على قيمتها بالريال.', 'Linked payments will change currency and retain their recorded SAR value.')}</p>
          {converted.length > 0 && !invalidConversion && <p>{t('إجمالي الدفعات بعد التحويل', 'Total payments after conversion')} <MoneyAmount amount={convertedTotal} currency={currency} lang={lang} /></p>}
          {invalidConversion && <p role="alert">{t('راجع المبلغ وسعر الصرف حتى يتّسع الدين للدفعات بعد التحويل.', 'Check the amount and exchange rate so the debt covers the converted payments.')}</p>}
        </div>}
        {plan && <div className="form-note movement-preview">
          {applied > 0 && <div>{direction === 'take' ? t('تحصيل من الدين القائم', 'Collected toward existing debt') : t('سداد من الدين القائم', 'Paid toward existing debt')} <MoneyAmount amount={applied} currency={currency} lang={lang} /></div>}
          {plan.remaining > 0 && <div>{direction === 'take' ? t('دين جديد علينا', 'New amount we owe') : t('دين جديد لنا', 'New amount owed to us')} <MoneyAmount amount={plan.remaining} currency={currency} lang={lang} /></div>}
        </div>}
      </fieldset>
      {error && <p className="error-box" role="alert">{error}</p>}
      <footer className="dialog-actions">
        <button className="btn secondary" type="button" onClick={close} disabled={busy}>{t('رجوع', 'Back')}</button>
        <button className="btn primary" type="submit" disabled={busy}><Check size={17} />{busy ? t('جارٍ الحفظ…', 'Saving…') : selected
          ? (direction === 'give' ? t('حفظ السداد', 'Save repayment') : t('حفظ التحصيل', 'Save collection'))
          : movement ? t('حفظ الحركة', 'Save movement') : debt ? t('حفظ الدفعة', 'Save payment') : t('حفظ الدين', 'Save debt')}</button>
      </footer>
    </form>
  </dialog>;
}

export function PaymentTargetDialog({ rows, data, lang, close, save }: {
  rows: Entry[]; data: Dataset; lang: Lang; close: () => void; save: (change: RecordChange) => Promise<void>;
}) {
  const t = translate(lang);
  const first = rows[0];
  const amount = rows.reduce((sum, row) => sum + row.amount, 0);
  const ids = new Set(rows.map(row => row.id));
  const choices = settlementChoices(data.entries.filter(entry => !ids.has(entry.id)), first.party, movementDirection(first), first.date)
    .filter(({ entry, balance }) => entry.currency === first.currency && entry.scope === first.scope && balance >= amount);
  const [target, setTarget] = useState(rows.every(row => row.settles_id === first.settles_id) ? first.settles_id ?? '' : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { node?.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !choices.some(({ entry }) => entry.id === target)) return;
    setBusy(true);
    setError('');
    try {
      await save({ type: 'payment-target', debtId: target, rows: rows.map(({ id, revision }) => ({ id, revision })) });
      close();
    } catch (problem) {
      setError(errorMessage(problem));
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="editor debt-editor" aria-labelledby="payment-target-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header className="dialog-head"><h2 id="payment-target-title">{t('تعديل ربط الدفعة', 'Change payment allocation')}</h2>
      <button type="button" className="icon-btn" aria-label={t('إغلاق', 'Close')} onClick={close} disabled={busy}><X size={19} /></button></header>
    <form onSubmit={submit}>
      <p className="form-note">{first.party} · <bdi>{first.date}</bdi> · <MoneyAmount amount={amount} currency={first.currency} lang={lang} /></p>
      {choices.length ? <Field title={t('مقابل أي دين؟', 'Apply to which debt?')}>
        <select value={target} onChange={event => setTarget(event.target.value)} disabled={busy} required>
          <option value="">{t('اختر الدين', 'Choose a debt')}</option>
          {choices.map(({ entry, balance }) => <option key={entry.id} value={entry.id}>{debtChoiceLabel(entry, balance, lang)}</option>)}
        </select>
      </Field> : <p>{t('لا يوجد دين بنفس العملة والنطاق يتسع لهذه الدفعة في تاريخها.', 'No debt in the same currency and scope can cover this payment on its date.')}</p>}
      {error && <p className="error-box" role="alert">{error}</p>}
      <footer className="dialog-actions">
        <button className="btn secondary" type="button" onClick={close} disabled={busy}>{t('رجوع', 'Back')}</button>
        <button className="btn primary" type="submit" disabled={busy || !choices.some(({ entry }) => entry.id === target) || rows.every(row => row.settles_id === target)}>
          <Check size={17} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('احفظ ربط الدفعة', 'Save payment allocation')}
        </button>
      </footer>
    </form>
  </dialog>;
}
