begin;

create table public.custody_funds (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  person text not null check (char_length(btrim(person)) between 1 and 120),
  purpose text not null check (char_length(btrim(purpose)) between 1 and 160),
  revision integer not null default 1 check (revision > 0),
  unique (owner_id, id)
);
alter table public.custody_funds enable row level security;
revoke all on public.custody_funds from public, anon, authenticated;
grant select on public.custody_funds to authenticated;
grant insert (id, person, purpose), update (person, purpose, revision) on public.custody_funds to authenticated;
create policy read_custody_funds on public.custody_funds for select to authenticated
  using ((owner_id = (select auth.uid()) and (select public.is_workspace_member()))
    or owner_id = (select alsindbad_private.viewed_workspace()));
create policy add_custody_funds on public.custody_funds for insert to authenticated
  with check (owner_id = (select auth.uid()) and (select public.is_workspace_member()));
create policy change_custody_funds on public.custody_funds for update to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_workspace_member()))
  with check (owner_id = (select auth.uid()) and (select public.is_workspace_member()));

alter table public.entries
  add column custody_fund_id uuid,
  add constraint entries_custody_fund_owner_fk foreign key (owner_id, custody_fund_id) references public.custody_funds(owner_id, id),
  add constraint entries_custody_fund_kind_check check (custody_fund_id is null or kind in ('funding', 'expense'));
create index entries_custody_fund on public.entries(owner_id, custody_fund_id) where custody_fund_id is not null;

create or replace function public.revise_entry(
  target uuid, expected integer, reason text, payload jsonb default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  original public.entries;
  candidate public.entries;
  voiding boolean := payload is null;
  settled bigint;
  first_payment date;
  principal bigint;
  purchased bigint;
  loaded bigint;
begin
  if caller is null or not public.is_workspace_member() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A correction reason is required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 0));
  select * into original from public.entries where id = target and owner_id = caller;
  if not found then raise exception 'Transaction not found'; end if;
  if original.voided_at is not null or original.revision is distinct from expected then
    raise exception 'This transaction changed. Refresh the ledger before retrying.';
  end if;

  if not voiding then
    candidate := jsonb_populate_record(original, payload);
    candidate.id := original.id;
    candidate.owner_id := caller;
    candidate.created_at := original.created_at;
    candidate.revision := original.revision + 1;
    candidate.voided_at := null;
    candidate.custody_excluded := coalesce(candidate.custody_excluded, false);
    candidate.invoice_vat_percent := coalesce(candidate.invoice_vat_percent, 15);
    candidate.paid_outside_custody := coalesce(candidate.paid_outside_custody, false);
    if candidate.kind is distinct from original.kind or candidate.settles_id is distinct from original.settles_id then
      raise exception 'Transaction type and debt link cannot be changed during a correction';
    end if;
    perform public.assert_entry_candidate(candidate);
  end if;

  select coalesce(sum(e.amount), 0), min(e.date) into settled, first_payment
    from public.entries as e where e.owner_id = caller and e.settles_id = target and e.voided_at is null;
  if settled > 0 then
    if voiding then raise exception 'Reverse the linked payments before voiding this debt'; end if;
    principal := case candidate.kind when 'purchase' then candidate.amount - candidate.paid else candidate.amount end;
    if candidate.currency is distinct from original.currency or candidate.party is distinct from original.party
      or candidate.scope is distinct from original.scope or candidate.date > first_payment or principal < settled then
      raise exception 'The correction must preserve the linked payments and their debt balance';
    end if;
  end if;

  if original.product_id is not null then
    select coalesce(sum(e.quantity), 0) into purchased from public.entries as e
      where e.owner_id = caller and e.product_id = original.product_id and e.voided_at is null and e.id <> target;
    select coalesce(sum(l.quantity), 0) into loaded from public.loads as l
      where l.owner_id = caller and l.product_id = original.product_id;
    if not voiding and candidate.product_id = original.product_id then
      purchased := purchased + candidate.quantity;
    end if;
    if purchased < loaded then raise exception 'The correction would remove stock already loaded in a container'; end if;
  end if;

  insert into public.entry_history (owner_id, entry_id, revision, action, reason, previous)
    values (caller, target, original.revision, case when voiding then 'void' else 'correct' end, btrim(reason), to_jsonb(original) - 'owner_id');
  if voiding then
    update public.entries set voided_at = now(), revision = original.revision + 1 where id = target and owner_id = caller;
  else
    update public.entries
    set date = candidate.date, party = candidate.party, description = candidate.description,
      category = candidate.category, scope = candidate.scope, currency = candidate.currency,
      amount = candidate.amount, paid = candidate.paid, rate = candidate.rate, method = candidate.method,
      product_id = candidate.product_id, quantity = candidate.quantity, receipt_path = candidate.receipt_path,
      container_id = candidate.container_id, opening = candidate.opening, revision = candidate.revision,
      invoice_number = candidate.invoice_number, invoice_items = candidate.invoice_items, notes = candidate.notes,
      paid_outside_custody = candidate.paid_outside_custody, custody_excluded = candidate.custody_excluded,
      invoice_vat_percent = candidate.invoice_vat_percent, custody_fund_id = candidate.custody_fund_id
    where id = target and owner_id = caller;
  end if;
end;
$$;
revoke all on function public.revise_entry(uuid, integer, text, jsonb) from public, anon;
grant execute on function public.revise_entry(uuid, integer, text, jsonb) to authenticated;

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
    'custody_funds', coalesce((select jsonb_agg(to_jsonb(f) - 'owner_id' order by f.person, f.purpose, f.id) from public.custody_funds f), '[]'::jsonb),
    'cash_transfers', coalesce((select jsonb_agg(to_jsonb(t) - 'owner_id') from public.cash_transfers t), '[]'::jsonb)
  ) end
  from (select alsindbad_private.viewed_workspace() is not null as read_only) access;
$$;

commit;
