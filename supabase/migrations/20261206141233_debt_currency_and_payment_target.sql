begin;

create function alsindbad_private.correct_debt_currency(target uuid, expected integer, payload jsonb, expected_payments jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  original public.entries;
  candidate public.entries;
  payment public.entries;
  revisions jsonb;
  sar_total bigint;
  converted_amount numeric;
  converted_rate numeric;
  total_paid bigint := 0;
  reason constant text := 'تصحيح عملة الدين والدفعات المرتبطة / Debt and linked payment currency correction';
begin
  if caller is null or not public.is_workspace_member() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 0));
  select * into original from public.entries e
    where e.owner_id = caller and e.id = target and e.voided_at is null and e.kind in ('borrow', 'lend');
  if not found or original.revision is distinct from expected then
    raise exception 'تغيّر الدين. حدّث البيانات قبل الحفظ / Debt changed. Refresh before saving.';
  end if;
  candidate := jsonb_populate_record(original, payload);
  if candidate.currency is null or candidate.currency = original.currency or candidate.amount is null
    or candidate.amount not between 1 and 100000000000 or candidate.rate is null or candidate.rate not between 0.000001 and 10000
    or (candidate.currency = 'SAR' and candidate.rate <> 1) or candidate.date is null then
    raise exception 'تحقق من العملة والمبلغ وسعر الصرف / Check the currency, amount, and exchange rate.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'revision', p.revision)), '[]'::jsonb) into revisions
    from public.entries p where p.owner_id = caller and p.settles_id = target and p.voided_at is null;
  if jsonb_typeof(expected_payments) is distinct from 'array' or not expected_payments @> revisions or not revisions @> expected_payments then
    raise exception 'تغيّرت الدفعات. حدّث البيانات قبل الحفظ / Payments changed. Refresh before saving.';
  end if;

  candidate.owner_id := caller;
  candidate.id := target;
  candidate.settles_id := null;
  perform public.assert_entry_candidate(candidate);
  for payment in select p.* from public.entries p where p.owner_id = caller and p.settles_id = target and p.voided_at is null loop
    if candidate.date > payment.date then raise exception 'تاريخ الدين بعد إحدى دفعاته / Debt date is later than a payment.'; end if;
    sar_total := round(payment.amount * payment.rate);
    -- Round once in the new currency and retain the historical SAR value.
    converted_amount := round(sar_total / candidate.rate);
    if converted_amount not between 1 and 100000000000 then
      raise exception 'مبلغ الدفعة المحوّل خارج النطاق / Converted payment is outside the supported amount range.';
    end if;
    converted_rate := case when round(converted_amount * candidate.rate) = sar_total then candidate.rate
      else round(sar_total::numeric / converted_amount, 6) end;
    if converted_rate not between 0.000001 and 10000 or round(converted_amount * converted_rate) <> sar_total then
      raise exception 'لا يمكن حفظ قيمة الدفعة بالريال بهذا السعر / Exchange rate cannot preserve the payment value in SAR.';
    end if;
    total_paid := total_paid + converted_amount;
    if total_paid > candidate.amount then
      raise exception 'الدفعات بعد التحويل تتجاوز مبلغ الدين / Converted payments exceed the debt amount.';
    end if;
    insert into public.entry_history (owner_id, entry_id, revision, action, reason, previous)
      values (caller, payment.id, payment.revision, 'correct', reason, to_jsonb(payment) - 'owner_id');
    update public.entries set currency = candidate.currency, amount = converted_amount, paid = converted_amount, rate = converted_rate,
      revision = payment.revision + 1 where id = payment.id and owner_id = caller;
  end loop;

  insert into public.entry_history (owner_id, entry_id, revision, action, reason, previous)
    values (caller, target, original.revision, 'correct', reason, to_jsonb(original) - 'owner_id');
  update public.entries set currency = candidate.currency, amount = candidate.amount, paid = candidate.amount, rate = candidate.rate,
    date = candidate.date, method = candidate.method, description = candidate.description, opening = candidate.opening,
    receipt_path = candidate.receipt_path, revision = original.revision + 1 where id = target and owner_id = caller;
end;
$$;

create function alsindbad_private.reassign_debt_payment(target_debt uuid, expected_rows jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  debt public.entries;
  payment public.entries;
  candidate public.entries;
  requested record;
  settlement_kind text;
  advance_kind text;
  reason constant text := 'تصحيح ربط الدفعة بالدين / Corrected payment allocation';
begin
  if caller is null or not public.is_workspace_member() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 0));
  if jsonb_typeof(expected_rows) is distinct from 'array' or jsonb_array_length(expected_rows) = 0 then
    raise exception 'اختر دفعة صالحة / Select a valid payment.';
  end if;
  select * into debt from public.entries e where e.owner_id = caller and e.id = target_debt and e.voided_at is null
    and e.kind in ('purchase', 'borrow', 'lend');
  if not found then raise exception 'الدين غير موجود / Debt not found.'; end if;
  settlement_kind := case debt.kind when 'lend' then 'collect' else 'repay' end;
  advance_kind := case debt.kind when 'lend' then 'borrow' else 'lend' end;

  for requested in select * from jsonb_to_recordset(expected_rows) as rows(id uuid, revision integer) order by id loop
    select * into payment from public.entries e where e.owner_id = caller and e.id = requested.id and e.voided_at is null;
    if not found or payment.opening or payment.id = target_debt or payment.kind not in (settlement_kind, advance_kind)
      or lower(btrim(payment.party)) <> lower(btrim(debt.party)) or payment.currency <> debt.currency or payment.scope <> debt.scope
      or payment.date < debt.date then
      raise exception 'الدين لا يطابق الدفعة / The selected debt does not match the payment.';
    end if;
    if payment.settles_id = target_debt and payment.revision in (requested.revision, requested.revision + 1) then continue; end if;
    if payment.revision is distinct from requested.revision then
      raise exception 'تغيّرت الدفعة. حدّث البيانات قبل الحفظ / Payment changed. Refresh before saving.';
    end if;
    if exists (select 1 from public.entries e where e.owner_id = caller and e.settles_id = payment.id and e.voided_at is null) then
      raise exception 'جزء من الحركة له دفعات مرتبطة / Part of this movement has linked payments.';
    end if;
    candidate := payment;
    candidate.kind := settlement_kind;
    candidate.settles_id := target_debt;
    candidate.party := debt.party;
    perform public.assert_entry_candidate(candidate);
    insert into public.entry_history (owner_id, entry_id, revision, action, reason, previous)
      values (caller, payment.id, payment.revision, 'correct', reason, to_jsonb(payment) - 'owner_id');
    update public.entries set kind = candidate.kind, settles_id = target_debt, party = debt.party, revision = payment.revision + 1
      where id = payment.id and owner_id = caller;
  end loop;
end;
$$;

revoke all on function alsindbad_private.correct_debt_currency(uuid, integer, jsonb, jsonb) from public, anon;
revoke all on function alsindbad_private.reassign_debt_payment(uuid, jsonb) from public, anon;
grant execute on function alsindbad_private.correct_debt_currency(uuid, integer, jsonb, jsonb) to authenticated;
grant execute on function alsindbad_private.reassign_debt_payment(uuid, jsonb) to authenticated;

create function public.correct_debt_currency(target uuid, expected integer, payload jsonb, expected_payments jsonb)
returns void language sql security invoker set search_path = ''
as $$ select alsindbad_private.correct_debt_currency(target, expected, payload, expected_payments); $$;

create function public.reassign_debt_payment(target_debt uuid, expected_rows jsonb)
returns void language sql security invoker set search_path = ''
as $$ select alsindbad_private.reassign_debt_payment(target_debt, expected_rows); $$;

revoke all on function public.correct_debt_currency(uuid, integer, jsonb, jsonb) from public, anon;
revoke all on function public.reassign_debt_payment(uuid, jsonb) from public, anon;
grant execute on function public.correct_debt_currency(uuid, integer, jsonb, jsonb) to authenticated;
grant execute on function public.reassign_debt_payment(uuid, jsonb) to authenticated;

commit;
