'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, X } from 'lucide-react';
import { supabase } from '@/lib/storage';
import type { Lang } from '@/lib/domain';
import { Field, translate } from './forms';

async function ownerAccountRequest(body: { action: 'status' } | { action: 'save'; username: string; password: string }) {
  const { data, error } = await supabase().functions.invoke<{ username: string | null }>('owner-account', { body });
  if (error || !data) {
    const response = error?.context;
    const details = response instanceof Response ? await response.json().catch(() => null) : null;
    throw new Error(details?.code ?? 'server');
  }
  return data.username;
}

export function OwnerAccountDialog({ lang, close }: { lang: Lang; close: () => void }) {
  const t = translate(lang);
  const [username, setUsername] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { node?.close(); };
  }, []);
  useEffect(() => {
    let active = true;
    ownerAccountRequest({ action: 'status' }).then(name => { if (active) setUsername(name); })
      .catch(() => { if (active) setError('load'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || busy || error === 'load') return;
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const name = await ownerAccountRequest({ action: 'save', username: String(values.get('username') ?? ''), password: String(values.get('password') ?? '') });
      setUsername(name);
      setStatus(username ? 'reset' : 'created');
      const password = form.elements.namedItem('password');
      if (password instanceof HTMLInputElement) password.value = '';
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'server');
    } finally { setBusy(false); }
  }

  const message = error === 'taken' ? t('اسم المستخدم مستخدم. اختر اسمًا ثانيًا.', 'This username is taken. Choose another.')
    : error === 'password' || error === 'input' ? t('تحقق من اليوزر وأدخل ٤ أرقام أو كلمة مرور من ١٠ خانات فأكثر.', 'Check the username and enter a four-digit PIN or a password of at least 10 characters.')
    : error === 'conflict' ? t('تغيّر الحساب. اقفل النافذة وافتحها من جديد.', 'The account changed. Close and reopen this window.')
    : error ? t('تعذّر الوصول لحساب المالك. حاول مرة أخرى.', 'Could not access the owner account. Try again.') : '';

  return <dialog ref={dialog} className="editor" aria-labelledby="owner-account-title" onCancel={event => { if (busy) event.preventDefault(); else close(); }}>
    <header className="dialog-head">
      <h2 id="owner-account-title">{t('حساب المالك', 'Owner account')}</h2>
      <button type="button" className="icon-btn" aria-label={t('إغلاق', 'Close')} disabled={busy} onClick={close}><X size={19} /></button>
    </header>
    <form onSubmit={submit}>
      <p className="form-note">{t('حساب مستقل يعرض سجلاتك الحالية للمالك.', 'A separate account lets the owner view your current records.')}</p>
      {loading && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}
      {!loading && error !== 'load' && <fieldset className="form-grid owner-account-fields" disabled={busy}>
        <Field title={t('اسم المستخدم', 'Username')} wide>
          <input name="username" type="text" dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false}
            key={username ?? 'new'} defaultValue={username ?? 'owner'} readOnly={Boolean(username)} pattern={'[A-Za-z0-9][A-Za-z0-9_\\-]{2,31}'} maxLength={32} required />
        </Field>
        <Field title={t('الرمز أو كلمة المرور', 'PIN or password')} wide>
          <input name="password" type="password" dir="ltr" autoComplete="new-password" maxLength={72}
            pattern="[0-9٠-٩۰-۹]{4}|.{10,72}" title={t('٤ أرقام أو كلمة مرور من ١٠ خانات فأكثر', 'Four digits or a password of at least 10 characters')}
            placeholder={t('٤ أرقام أو كلمة مرور أطول', 'Four digits or a longer password')} required />
        </Field>
      </fieldset>}
      {message && <p className="error-box" role="alert">{message}</p>}
      {status && <p role="status" className="form-note">{status === 'created' ? t('الحساب جاهز. يقدر المالك يدخل باليوزر والرمز أو كلمة المرور.', 'The account is ready. The owner can sign in with the username and PIN or password.')
        : t('تم تحديث بيانات الدخول.', 'Sign-in credentials updated.')}</p>}
      <footer className="dialog-actions">
        <button type="button" className="btn secondary" disabled={busy} onClick={close}>{t('إغلاق', 'Close')}</button>
        {!loading && error !== 'load' && <button className="btn primary" type="submit" disabled={busy}><Check size={17} />{busy ? t('جارٍ الحفظ…', 'Saving…') : username ? t('تغيير بيانات الدخول', 'Change sign-in credentials') : t('إنشاء حساب المالك', 'Create owner account')}</button>}
      </footer>
    </form>
  </dialog>;
}
