'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import { Calculator, ChartNoAxesCombined, CircleDollarSign, ClipboardList, Globe2, LayoutDashboard, LogOut, Menu, Plus, ReceiptText, RefreshCw, Ship, ShoppingBag, UserRound, Wallet, X } from 'lucide-react';
import { activeEntries, emptyData, type Container, type Dataset, type Lang } from '@/lib/domain';
import { debtAccounts, debtAccountKey } from '@/lib/debt-accounts';
import { advanceContainer, configured, correctDebtCurrency, downloadReceipt, loadData, reassignDebtPayment, reviseEntry, saveAccountNote, saveCashTransfer, saveContainerManifest, saveCustodyFund, saveDebtMovement, saveEntry, saveLoad, setCustodyExclusion, supabase, uploadReceipt, WorkspaceAccessError } from '@/lib/storage';
import { EditorDialog, errorMessage, translate, type Editor, type RecordChange } from './forms';
import { DebtEditorDialog, PaymentTargetDialog } from './debt-editor';
import { DebtAccounts } from './debt-accounts';
import { PurchaseEditorDialog } from './purchase-editor';
import { ShipmentEditor } from './shipment-editor';
import { Shipments } from './shipments';
import { Dashboard, Ledger } from './views';
import { Reports } from './reports';
import { CashTransferEditor, Custody, CustodyExclusionEditor, InvoicePaymentEditor } from './custody';
import { CustodyFundEditor, PersonCustody } from './person-custody';
import { SignIn } from './sign-in';
import { OwnerAccountDialog } from './owner-account';
import { emailForLogin, normalizeOwnerPin, normalizeUsername } from '../../supabase/functions/owner-account/login';

const Pricing = dynamic(() => import('./pricing').then(module => module.Pricing));

const navigation = [
  { id: 'overview', labels: ['نظرة عامة', 'Overview'], icon: LayoutDashboard },
  { id: 'ledger', labels: ['الحركات المالية', 'Transactions'], icon: ClipboardList },
  { id: 'custody', labels: ['العهدة', 'Custody'], icon: Wallet },
  { id: 'purchases', labels: ['المشتريات والمصاريف', 'Purchases and expenses'], icon: ShoppingBag },
  { id: 'debts', labels: ['الديون والسلف', 'Debts and advances'], icon: CircleDollarSign },
  { id: 'shipments', labels: ['الحاويات والشحن', 'Containers'], icon: Ship },
  { id: 'pricing', labels: ['التسعير والربح', 'Pricing and profit'], icon: Calculator },
  { id: 'receipts', labels: ['الفواتير', 'Invoices'], icon: ReceiptText },
  { id: 'reports', labels: ['التقارير', 'Reports'], icon: ChartNoAxesCombined },
] as const;
type Section = typeof navigation[number]['id'];
const languageKey = 'alsindbad.language';

export default function Workspace() {
  const [lang, setLang] = useState<Lang>('ar');
  const [userId, setUserId] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(!configured);
  const [data, setData] = useState<Dataset>(emptyData);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [section, setSection] = useState<Section>('overview');
  const [pricingOpened, setPricingOpened] = useState(false);
  const [purchaseView, setPurchaseView] = useState<'purchase' | 'expense'>('purchase');
  const [custodyView, setCustodyView] = useState<'main' | 'people'>('main');
  const [custodyFundId, setCustodyFundId] = useState<string | null>(null);
  const [containerId, setContainerId] = useState<string | null>(null);
  const [manifestRefreshing, setManifestRefreshing] = useState(false);
  const [debtAccountId, setDebtAccountId] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [ownerAccount, setOwnerAccount] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const menuClose = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState<'access' | 'refresh' | null>(null);
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const t = translate(lang);

  function closeMenu() {
    setMenu(false);
    requestAnimationFrame(() => menuToggle.current?.focus());
  }

  useEffect(() => {
    if (!menu) return;
    menuClose.current?.focus();
    const viewport = window.matchMedia('(max-width: 900px)');
    const onResize = () => { if (!viewport.matches) setMenu(false); };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeMenu(); }
    };
    viewport.addEventListener('change', onResize);
    window.addEventListener('keydown', onEscape);
    return () => { viewport.removeEventListener('change', onResize); window.removeEventListener('keydown', onEscape); };
  }, [menu]);

  useEffect(() => {
    try {
      if (localStorage.getItem(languageKey) === 'en') setLang('en');
    } catch { /* Continue with the default language. */ }
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);
  useEffect(() => {
    if (!configured) return;
    try {
      const { data: auth } = supabase().auth.onAuthStateChange((_event, session) => {
        setUserId(session?.user.id ?? null);
        setAuthReady(true);
      });
      return () => auth.subscription.unsubscribe();
    } catch (problem) {
      setError(errorMessage(problem));
      setAuthReady(true);
    }
  }, []);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    setLoadError(null);
    loadData().then(result => {
      if (active) { setData(result); setLoadedFor(userId); setManifestRefreshing(false); }
    }).catch(problem => {
      if (!active) return;
      if (problem instanceof WorkspaceAccessError) {
        setLoadedFor(null);
        setData(emptyData());
        setEditor(null);
        setLoadError('access');
      } else setLoadError('refresh');
      setManifestRefreshing(false);
    });
    return () => { active = false; };
  }, [userId, refresh]);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(''), 4200);
    return () => clearTimeout(timeout);
  }, [notice]);

  function switchLanguage() {
    const next = lang === 'ar' ? 'en' : 'ar';
    setLang(next);
    try { localStorage.setItem(languageKey, next); } catch { /* Preference lasts for this page. */ }
  }
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const identifier = String(form.get('identifier') ?? '');
      const password = String(form.get('password') ?? '');
      const email = emailForLogin(identifier);
      const credentialsError = t('تعذر تسجيل الدخول. تحقق من بيانات الدخول.', 'Sign-in failed. Check your credentials.');
      if (!email) { setError(credentialsError); return; }
      const username = normalizeUsername(identifier);
      const pin = username && normalizeOwnerPin(password);
      if (pin) {
        const { data, error: pinProblem } = await supabase().functions.invoke<{ access_token: string; refresh_token: string }>('owner-pin-login', { body: { username, pin } });
        if (pinProblem || !data?.access_token || !data.refresh_token) { setError(credentialsError); return; }
        const { error: sessionProblem } = await supabase().auth.setSession(data);
        if (sessionProblem) setError(credentialsError);
        return;
      }
      const { error: problem } = await supabase().auth.signInWithPassword({ email, password });
      if (problem) setError(credentialsError);
    } catch (problem) { setError(errorMessage(problem)); }
    finally { setBusy(false); }
  }
  async function exitWorkspace() {
    setError('');
    setBusy(true);
    try {
      const { error: problem } = await supabase().auth.signOut({ scope: 'local' });
      if (problem) throw problem;
      setUserId(null);
      setData(emptyData());
      setLoadedFor(null);
      setManifestRefreshing(false);
      setSection('overview');
      setPricingOpened(false);
      setPurchaseView('purchase');
      setCustodyView('main');
      setCustodyFundId(null);
      setContainerId(null);
      setDebtAccountId(null);
      setEditor(null);
      setOwnerAccount(false);
      setMenu(false);
      setNotice('');
    } catch (problem) { setError(errorMessage(problem)); }
    finally { setBusy(false); }
  }
  function navigate(target: Section) {
    setSection(target);
    if (target === 'pricing') setPricingOpened(true);
    setMenu(false);
    setError('');
    window.scrollTo(0, 0);
  }
  async function record(change: RecordChange) {
    if (data.read_only) throw new Error(t('هذا الحساب للعرض فقط.', 'This account is read-only.'));
    if (change.type === 'custody-exclusion') {
      await setCustodyExclusion(change.original, change.excluded);
    } else if (change.type === 'account-note') {
      await saveAccountNote(change.value, change.expected);
    } else if (change.type === 'transfer') {
      await saveCashTransfer(change.value, change.expected, change.remove);
    } else if (change.type === 'custody-fund') {
      await saveCustodyFund(change.value, change.expected);
      setCustodyFundId(change.value.id);
    } else if (change.type === 'entry') {
      const entry = change.value;
      if (change.receipt) entry.receipt_path = await uploadReceipt(change.receipt, entry.id);
      if (change.original && change.currencyPayments) await correctDebtCurrency(change.original, entry, change.currencyPayments);
      else if (change.original) await reviseEntry(change.original, change.reason, entry);
      else await saveEntry(entry);
    } else if (change.type === 'payment-target') {
      await reassignDebtPayment(change.debtId, change.rows);
    } else if (change.type === 'movement') {
      const path = change.receipt ? await uploadReceipt(change.receipt, change.value.id) : undefined;
      await saveDebtMovement(change.value, change.allocations, path);
      setDebtAccountId(debtAccountKey(change.value.party));
    } else if (change.type === 'void') {
      await reviseEntry(change.original, change.reason, null);
    } else if (change.type === 'manifest') {
      await saveContainerManifest(change.value, change.lines, change.expected, change.expenses);
      setContainerId(change.value.id);
      setManifestRefreshing(true);
    } else {
      await saveLoad(change.value);
    }
    setRefresh(n => n + 1);
    setNotice(change.type === 'void' ? t('أُزيلت الحركة من الأرصدة.', 'Transaction removed from balances.') : t('تم الحفظ بنجاح.', 'Saved successfully.'));
  }
  async function changeStatus(container: Container) {
    if (data.read_only || updating || container.status === 'arrived') return;
    setError('');
    setUpdating(container.id);
    try {
      await advanceContainer(container);
      setRefresh(n => n + 1);
      setNotice(t('تم تحديث حالة الحاوية.', 'Container status updated.'));
    } catch (problem) { setError(errorMessage(problem)); }
    finally { setUpdating(''); }
  }
  async function receipt(path: string) {
    setError('');
    try { await downloadReceipt(path); }
    catch (problem) { setError(errorMessage(problem)); }
  }
  const languageButton = <button className="btn secondary lang-btn" onClick={switchLanguage}><Globe2 size={16} /><span>{t('English', 'العربية')}</span></button>;

  if (!authReady || !userId) return <SignIn lang={lang} ready={authReady} configured={configured}
    busy={busy} error={error} submit={signIn} switchLanguage={switchLanguage} />;

  const current = navigation.find(page => page.id === section)!;
  const entries = [...data.entries].sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
  const currentEntries = activeEntries(entries);
  const ready = loadedFor === userId;
  const readOnly = Boolean(data.read_only);
  const edit = (next: Editor) => { if (!readOnly || next.type === 'history') setEditor(next); };
  const expenseView = section === 'purchases' && purchaseView === 'expense';
  const action = section === 'custody' ? (custodyView === 'people' ? t('عهدة جديدة', 'New custody fund') : t('استلام عهدة', 'Receive funds')) : section === 'shipments' ? t('حاوية جديدة', 'New container') : expenseView ? t('إضافة مصروف', 'Add expense') :
    section === 'purchases' || section === 'receipts' ? t('إضافة فاتورة', 'Add invoice') : section === 'debts' ? t('إضافة حركة', 'Add movement') : t('عملية جديدة', 'New transaction');
  function openEditor() {
    if (section === 'shipments') setEditor({ type: 'manifest' });
    else if (section === 'custody') setEditor(custodyView === 'people' ? { type: 'custody-fund' } : { type: 'entry', kind: 'funding', fundingOnly: true });
    else if (section === 'debts') {
      const account = debtAccounts(currentEntries).find(item => item.key === debtAccountId);
      const balances = [...(account?.balances.values() ?? [])];
      setEditor({ type: 'movement', party: account?.name,
        currency: new Set(balances.map(balance => balance.currency)).size === 1 ? balances[0].currency : undefined,
        scope: new Set(balances.map(balance => balance.scope)).size === 1 ? balances[0].scope : undefined });
    }
    else if (expenseView) setEditor({ type: 'entry', kind: 'expense', expenseOnly: true });
    else if (section === 'purchases' || section === 'receipts') setEditor({ type: 'purchase' });
    else setEditor({ type: 'entry', kind: 'expense' });
  }

  return <div className="workspace" data-read-only={readOnly || undefined}>
    {menu && <div className="sidebar-overlay no-print" aria-hidden="true" onClick={closeMenu} />}
    <aside id="workspace-sidebar" className={'sidebar no-print' + (menu ? ' sidebar-open' : '')}>
      <div className="sidebar-head">
        <img className="sidebar-logo" src="/brand/alsindbad-wordmark.png" width={1774} height={887} alt={t('شعار السندباد', 'ALSINDBAD logo')} />
        {menu && <button ref={menuClose} className="icon-btn sidebar-close" aria-label={t('إغلاق القائمة', 'Close navigation')} onClick={closeMenu}><X size={20} /></button>}
      </div>
      <nav aria-label={t('القائمة الرئيسية', 'Main navigation')}>{navigation.map(({ id, labels, icon: Icon }) => <button key={id} className={id === section ? 'nav-active' : ''} aria-current={id === section ? 'page' : undefined} onClick={() => navigate(id)}>
        <Icon size={18} strokeWidth={1.8} /><span>{t(labels[0], labels[1])}</span>
      </button>)}</nav>
      <div className="sidebar-bottom">
        {ready && !readOnly && <button className="btn sidebar-exit" onClick={() => { setMenu(false); setOwnerAccount(true); }}><UserRound size={17} />{t('حساب المالك', 'Owner account')}</button>}
        <button className="btn sidebar-exit" disabled={busy} onClick={exitWorkspace}><LogOut size={17} />{t('تسجيل الخروج', 'Sign out')}</button>
      </div>
    </aside>
    <div className="app-content" inert={menu}>
      <header className="topbar no-print">
        <button ref={menuToggle} className="icon-btn mobile-menu" onClick={() => setMenu(true)} aria-label={t('القائمة الرئيسية', 'Main menu')} aria-controls="workspace-sidebar" aria-expanded={menu}><Menu size={20} /></button>
        <div className="actions">{ready && <button className="icon-btn" onClick={() => setRefresh(n => n + 1)} aria-label={t('تحديث البيانات', 'Refresh data')}><RefreshCw size={16} /></button>}{languageButton}</div>
      </header>
      <main className="main-content">
        <div className="page-heading no-print"><h1>{t(current.labels[0], current.labels[1])}</h1>
          {ready && readOnly && <span className="tag">{t('للعرض فقط', 'View only')}</span>}
          {ready && !readOnly && section !== 'reports' && section !== 'pricing' && <button className="btn primary" onClick={openEditor}><Plus size={19} />{action}</button>}
        </div>
        {error && <div className="error-box no-print" role="alert">{error}</div>}
        {loadError && <div className="error-box no-print" role="alert">
          {loadError === 'access' ? t('الحساب غير مصرّح له بدخول مساحة العمل.', 'Account is not authorized to access this workspace.')
            : t('تعذّر جلب أحدث السجلات. حاول مرة أخرى.', 'Could not fetch the latest records. Try again.')}
          <button className="btn secondary" onClick={() => setRefresh(n => n + 1)}>{t('إعادة المحاولة', 'Retry')}</button>
        </div>}
        {!ready && !loadError && !error && <p role="status" className="panel empty">{t('جارٍ تحميل السجلات…', 'Loading records…')}</p>}
        {ready && <>
          {section === 'overview' && <Dashboard data={data} entries={currentEntries} lang={lang} navigate={navigate} onReceipt={receipt} edit={edit} />}
          {section === 'custody' && <>
            <div className="actions purchase-switch" role="group" aria-label={t('حسابات العهدة', 'Custody accounts')}>
              <button className="btn secondary" aria-pressed={custodyView === 'main'} onClick={() => setCustodyView('main')}>{t('العهدة الرئيسية', 'Main custody')}</button>
              <button className="btn secondary" aria-pressed={custodyView === 'people'} onClick={() => setCustodyView('people')}>{t('عهد لدى أشخاص', 'Funds held by others')}</button>
            </div>
            {custodyView === 'main' ? <Custody data={data} lang={lang} edit={edit} onReceipt={receipt} />
              : <PersonCustody data={data} lang={lang} selected={custodyFundId} select={setCustodyFundId} edit={edit} onReceipt={receipt} />}
          </>}
          {(section === 'ledger' || section === 'receipts') && <Ledger key={section} entries={entries} lang={lang} kind={section === 'receipts' ? 'receipts' : undefined} onReceipt={receipt} edit={edit} />}
          {section === 'purchases' && <>
            <div className="actions purchase-switch" role="group" aria-label={t('المشتريات والمصاريف', 'Purchases and expenses')}>
              <button className="btn secondary" aria-pressed={purchaseView === 'purchase'} onClick={() => setPurchaseView('purchase')}>{t('المشتريات', 'Purchases')}</button>
              <button className="btn secondary" aria-pressed={purchaseView === 'expense'} onClick={() => setPurchaseView('expense')}>{t('المصاريف', 'Expenses')}</button>
            </div>
            <Ledger key={purchaseView} entries={entries} lang={lang} kind={purchaseView} onReceipt={receipt} edit={edit} />
          </>}
          {section === 'debts' && <DebtAccounts entries={currentEntries} notes={data.account_notes ?? []} save={record} lang={lang} selected={debtAccountId} select={setDebtAccountId} edit={edit} onReceipt={receipt} readOnly={readOnly} />}
          {section === 'shipments' && (manifestRefreshing
            ? <p role="status" className="panel empty">{t('جارٍ تحديث الحمولة…', 'Refreshing the manifest…')}</p>
            : <Shipments data={data} lang={lang} selected={containerId} select={setContainerId} edit={edit} advance={changeStatus} updating={updating} onReceipt={receipt} />)}
          {pricingOpened && <div hidden={section !== 'pricing'}><Pricing key={userId} data={data} lang={lang} /></div>}
          {section === 'reports' && <Reports data={data} lang={lang} />}
        </>}
      </main>
    </div>
    {notice && <div className="toast no-print" role="status">{notice}</div>}
    {ownerAccount && ready && !readOnly && <OwnerAccountDialog key={userId} lang={lang} close={() => setOwnerAccount(false)} />}
    {editor && ready && (!readOnly || editor.type === 'history') && (editor.type === 'custody-exclusion'
      ? <CustodyExclusionEditor original={editor.original} excluded={editor.excluded} lang={lang} close={() => setEditor(null)} save={record} />
      : editor.type === 'invoice-payment'
      ? <InvoicePaymentEditor original={editor.original} data={data} lang={lang} close={() => setEditor(null)} save={record} />
      : editor.type === 'transfer'
      ? <CashTransferEditor original={editor.original} lang={lang} close={() => setEditor(null)} save={record} />
      : editor.type === 'custody-fund'
      ? <CustodyFundEditor original={editor.original} lang={lang} close={() => setEditor(null)} save={record} />
      : editor.type === 'manifest'
      ? <ShipmentEditor container={editor.container} data={data} lang={lang} close={() => setEditor(null)} save={record} />
      : editor.type === 'purchase'
      ? <PurchaseEditorDialog editor={editor} data={data} lang={lang} close={() => setEditor(null)} save={record} />
      : editor.type === 'payment-target'
      ? <PaymentTargetDialog rows={editor.rows} data={data} lang={lang} close={() => setEditor(null)} save={record} />
      : editor.type === 'debt' || editor.type === 'settlement' || editor.type === 'movement'
      ? <DebtEditorDialog editor={editor} data={data} lang={lang} close={() => setEditor(null)} save={record} />
      : <EditorDialog editor={editor} data={data} lang={lang} close={() => setEditor(null)} save={record} onReceipt={receipt} openPurchase={() => edit({ type: 'purchase' })}
        correctInvoicePayment={original => edit({ type: 'invoice-payment', original })} />)}
  </div>;
}
