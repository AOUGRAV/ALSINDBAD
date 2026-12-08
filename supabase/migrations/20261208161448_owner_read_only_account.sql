begin;

create table public.workspace_owner_access (
  workspace_id uuid primary key references public.workspace_members(user_id) on delete cascade,
  viewer_id uuid not null unique references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9][a-z0-9_-]{2,31}$'),
  check (workspace_id <> viewer_id)
);
alter table public.workspace_owner_access enable row level security;
revoke all on public.workspace_owner_access from public, anon, authenticated;
grant select, insert on public.workspace_owner_access to service_role;
grant select on public.workspace_members to service_role;

create function alsindbad_private.viewed_workspace() returns uuid
language sql stable security definer set search_path = ''
as $$
  select a.workspace_id from public.workspace_owner_access a where a.viewer_id = (select auth.uid());
$$;
revoke all on function alsindbad_private.viewed_workspace() from public, anon;
grant execute on function alsindbad_private.viewed_workspace() to authenticated;

create policy workspace_owner_reads_entries on public.entries for select to authenticated
  using (owner_id = (select alsindbad_private.viewed_workspace()));
create policy workspace_owner_reads_products on public.products for select to authenticated
  using (owner_id = (select alsindbad_private.viewed_workspace()));
create policy workspace_owner_reads_containers on public.containers for select to authenticated
  using (owner_id = (select alsindbad_private.viewed_workspace()));
create policy workspace_owner_reads_loads on public.loads for select to authenticated
  using (owner_id = (select alsindbad_private.viewed_workspace()));
create policy workspace_owner_reads_invoice_loads on public.container_invoice_loads for select to authenticated
  using (included and owner_id = (select alsindbad_private.viewed_workspace()));
create policy workspace_owner_reads_history on public.entry_history for select to authenticated
  using (owner_id = (select alsindbad_private.viewed_workspace()));
create policy workspace_owner_reads_debt_notes on public.debt_account_notes for select to authenticated
  using (owner_id = (select alsindbad_private.viewed_workspace()));
create policy workspace_owner_reads_transfers on public.cash_transfers for select to authenticated
  using (owner_id = (select alsindbad_private.viewed_workspace()));
create policy workspace_owner_reads_pricing on public.pricing_sheets for select to authenticated
  using (owner_id = (select alsindbad_private.viewed_workspace()));
create policy workspace_owner_reads_receipts on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and split_part(name, '/', 1) = (select alsindbad_private.viewed_workspace())::text);

create or replace function public.workspace_snapshot() returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select case when public.is_workspace_member() or access.read_only then jsonb_build_object(
    'read_only', access.read_only,
    'entries', coalesce((select jsonb_agg(to_jsonb(e) - 'owner_id') from public.entries e), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(to_jsonb(p) - 'owner_id') from public.products p), '[]'::jsonb),
    'containers', coalesce((select jsonb_agg(to_jsonb(c) - 'owner_id') from public.containers c), '[]'::jsonb),
    'loads', coalesce((select jsonb_agg(to_jsonb(l) - 'owner_id') from public.loads l), '[]'::jsonb),
    'invoice_loads', coalesce((select jsonb_agg(to_jsonb(l) - 'owner_id' - 'included') from public.container_invoice_loads l where l.included), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(to_jsonb(h) - 'owner_id') from public.entry_history h), '[]'::jsonb),
    'account_notes', coalesce((select jsonb_agg(to_jsonb(n) - 'owner_id') from public.debt_account_notes n), '[]'::jsonb),
    'cash_transfers', coalesce((select jsonb_agg(to_jsonb(t) - 'owner_id') from public.cash_transfers t), '[]'::jsonb)
  ) end
  from (select alsindbad_private.viewed_workspace() is not null as read_only) access;
$$;

commit;
