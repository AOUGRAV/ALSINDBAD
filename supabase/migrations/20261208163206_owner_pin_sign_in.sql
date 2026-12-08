begin;

alter table public.workspace_owner_access
  add column pin_key text not null default (gen_random_uuid()::text || gen_random_uuid()::text),
  add column pin_attempts integer not null default 0 check (pin_attempts between 0 and 5),
  add column pin_window_started_at timestamptz;

grant update (pin_attempts, pin_window_started_at) on public.workspace_owner_access to service_role;

create function public.reserve_owner_pin_attempt(target_username text)
returns table (viewer_id uuid, pin_key text)
language sql security invoker set search_path = ''
as $$
  update public.workspace_owner_access a
  set pin_attempts = case when a.pin_window_started_at > statement_timestamp() - interval '1 day' then a.pin_attempts + 1 else 1 end,
    pin_window_started_at = case when a.pin_window_started_at > statement_timestamp() - interval '1 day' then a.pin_window_started_at else statement_timestamp() end
  where a.username = target_username
    and (a.pin_attempts < 5 or a.pin_window_started_at <= statement_timestamp() - interval '1 day')
  returning a.viewer_id, a.pin_key;
$$;

revoke all on function public.reserve_owner_pin_attempt(text) from public, anon, authenticated;
grant execute on function public.reserve_owner_pin_attempt(text) to service_role;

commit;
