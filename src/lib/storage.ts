import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { type AccountNote, type CashTransfer, type CustodyFund, type Dataset, type Entry, type Container, type ContainerDraft, type ContainerExpenses, type InvoiceLoadDraft, type LoadDraft } from './domain';
import { receiptExtension } from './receipt';
import { type DebtMovement, type EntryRevision, type MovementAllocation } from './debt-accounts';
import { downloadBlob } from './download-report';
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let client: SupabaseClient | null = null;
const unspecifiedPayee = '—';

// Older ledger records require a stored party even for expenses with no payee.
const entryPayload = (entry: Entry) => entry.kind === 'expense' && !entry.party ? { ...entry, party: unspecifiedPayee } : entry;
const readEntry = (entry: Entry) => entry.kind === 'expense' && entry.party === unspecifiedPayee ? { ...entry, party: '' } : entry;

export const configured = Boolean(url && key);
export function supabase() {
  if (!url || !key) throw new Error('Supabase is not configured');
  return client ??= createClient(url, key);
}
export class WorkspaceAccessError extends Error {
  constructor() {
    super('الحساب غير مصرّح له بدخول مساحة العمل / Account is not authorized');
  }
}
export async function loadData(): Promise<Dataset> {
  const { data, error, status } = await supabase().rpc('workspace_snapshot');
  if (status === 401 || status === 403 || (!error && !data)) throw new WorkspaceAccessError();
  if (error) throw error;
  const snapshot = data as Dataset;
  return { ...snapshot, cash_transfers: snapshot.cash_transfers ?? [], account_notes: snapshot.account_notes ?? [], entries: snapshot.entries.map(readEntry),
    history: snapshot.history.map(item => ({ ...item, previous: readEntry(item.previous) })) };
}
export async function saveAccountNote(value: Pick<AccountNote, 'party_key' | 'notes'>, expected: number) {
  const { error } = await supabase().rpc('save_account_note', { party: value.party_key, note: value.notes, expected });
  if (error) throw error;
}
export async function saveCashTransfer(value: CashTransfer, expected: number, remove = false) {
  const { error } = await supabase().rpc('save_cash_transfer', { payload: value, expected, remove });
  if (error) throw error;
}
export async function saveCustodyFund(value: Omit<CustodyFund, 'revision'>, expected?: number) {
  const table = supabase().from('custody_funds');
  if (expected === undefined) {
    const { error } = await table.insert(value);
    if (!error) return;
    if (error.code === '23505') {
      const { data } = await table.select('person,purpose').eq('id', value.id).maybeSingle();
      if (data?.person === value.person && data.purpose === value.purpose) return;
    }
    throw error;
  }
  const { data, error } = await table.update({ person: value.person, purpose: value.purpose, revision: expected + 1 })
    .eq('id', value.id).eq('revision', expected).select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('تغيّرت العهدة. حدّث البيانات قبل التعديل / This custody fund changed. Refresh before editing.');
}
export async function setCustodyExclusion(original: Entry, excluded: boolean) {
  const { error } = await supabase().rpc('set_entry_custody_exclusion', { target: original.id, expected: original.revision, excluded });
  if (error) throw error;
}
export async function saveEntry(entry: Entry) {
  const { error } = await supabase().rpc('record_entry', { payload: entryPayload(entry) });
  if (error) throw error;
}
export async function saveDebtMovement(movement: DebtMovement, allocations: MovementAllocation[], receiptPath?: string) {
  const { error } = await supabase().rpc('record_debt_movement', {
    payload: { ...movement, receipt_path: receiptPath ?? null }, expected_allocations: allocations,
  });
  if (error) throw error;
}
export async function reviseEntry(original: Entry, reason: string, replacement: Entry | null) {
  const { error } = await supabase().rpc('revise_entry', {
    target: original.id, expected: original.revision, reason, payload: replacement ? entryPayload(replacement) : null,
  });
  if (error) throw error;
}
export async function correctDebtCurrency(original: Entry, replacement: Entry, payments: EntryRevision[]) {
  const { error } = await supabase().rpc('correct_debt_currency', {
    target: original.id, expected: original.revision, payload: replacement, expected_payments: payments,
  });
  if (error) throw error;
}
export async function reassignDebtPayment(debtId: string, rows: EntryRevision[]) {
  const { error } = await supabase().rpc('reassign_debt_payment', { target_debt: debtId, expected_rows: rows });
  if (error) throw error;
}
export async function saveContainerManifest(container: ContainerDraft, lines: InvoiceLoadDraft[], expected?: number, expenses?: ContainerExpenses) {
  const { error } = await supabase().rpc(expenses ? 'save_container_with_expenses' : 'save_container_manifest', { payload: container, lines, expected: expected ?? null, ...(expenses ? { expenses } : {}) });
  if (error) throw error;
}
export async function saveLoad(load: LoadDraft) {
  const { error } = await supabase().rpc('record_load', { payload: load });
  if (error) throw error;
}
export async function advanceContainer(container: Container) {
  const { error } = await supabase().rpc('advance_container', { target: container.id, expected: container.status });
  if (error) throw error;
}
export async function uploadReceipt(file: File, entryId: string) {
  const extension = receiptExtension(file);
  const { data: { user } } = await supabase().auth.getUser();
  if (!user) throw new Error('انتهت الجلسة / Session expired');
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const path = `${user.id}/${entryId}-${hash}.${extension}`;
  const { error } = await supabase().storage.from('receipts').upload(path, file);
  if (error && (!('statusCode' in error) || String(error.statusCode) !== '409')) throw error;
  return path;
}
export async function downloadReceipt(path: string) {
  const { data, error } = await supabase().storage.from('receipts').download(path);
  if (error) throw error;
  downloadBlob(data, 'ALSINDBAD-' + path.split('/').at(-1));
}
