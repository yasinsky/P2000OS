-- Legacy claims do not prove delivery. Conservatively mark possible historical
-- recipients unknown, never successful, so upgrading cannot blindly resend.
create table public.ei_guide_deliveries (
  user_id uuid not null references auth.users(id) on delete cascade,
  email_type text not null check (email_type in ('manual_guide_request', 'post_verification_guide')),
  recipient text not null check (length(recipient) between 3 and 320),
  state text not null default 'requested' check (state in ('requested', 'sending', 'sent', 'failed', 'unknown')),
  attempt_id uuid,
  attempts integer not null default 0,
  provider_message_id text,
  last_error text,
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(user_id, email_type, recipient)
);
alter table public.ei_guide_deliveries enable row level security;
create policy guide_deliveries_select_own on public.ei_guide_deliveries
  for select using (auth.uid() = user_id);
revoke all on table public.ei_guide_deliveries from public, anon, authenticated;
grant select on table public.ei_guide_deliveries to authenticated;
grant all on table public.ei_guide_deliveries to service_role;

insert into public.ei_guide_deliveries(user_id,email_type,recipient,state,last_error)
select l.user_id,l.email_type,a.email_normalized,'unknown',
  'Legacy account-level claim; recipient delivery was not recorded. Administrator reconciliation required.'
from public.ei_lifecycle_emails l
join public.ei_verified_email_addresses a on a.user_id = l.user_id
where l.email_type = 'manual_guide_request' and a.is_verified and a.disabled_at is null
on conflict do nothing;

insert into public.ei_guide_deliveries(user_id,email_type,recipient,state,last_error)
select l.user_id,l.email_type,
  split_part(u.email,'@',1) || '@' || lower(split_part(u.email,'@',2)),
  'unknown','Legacy automatic guide claim; provider acceptance was not recorded. Administrator reconciliation required.'
from public.ei_lifecycle_emails l join auth.users u on u.id = l.user_id
where l.email_type = 'post_verification_guide' and u.email is not null
on conflict do nothing;

-- Only a definitive failure may be reclaimed. Neither a lost response nor a
-- crashed sending process is automatically retried: Postmark has no idempotency
-- key contract here, so such attempts require operator reconciliation.
create function public.claim_ei_guide_delivery(
  target_user_id uuid, target_email_type text, target_recipient text, target_attempt_id uuid
) returns boolean language plpgsql volatile security definer set search_path = public as $$
declare claimed boolean;
begin
  insert into public.ei_guide_deliveries(user_id, email_type, recipient)
  values(target_user_id, target_email_type, target_recipient)
  on conflict do nothing;
  update public.ei_guide_deliveries
    set state = 'sending', attempt_id = target_attempt_id, attempts = attempts + 1,
        last_error = null, updated_at = now()
    where user_id = target_user_id and email_type = target_email_type and recipient = target_recipient
      and state in ('requested', 'failed');
  claimed := found;
  return claimed;
end;
$$;
revoke all on function public.claim_ei_guide_delivery(uuid,text,text,uuid) from public, anon, authenticated;
grant execute on function public.claim_ei_guide_delivery(uuid,text,text,uuid) to service_role;

create function public.finish_ei_guide_delivery(
  target_user_id uuid, target_email_type text, target_recipient text,
  target_attempt_id uuid, target_state text, target_message_id text, target_error text
) returns boolean language plpgsql volatile security definer set search_path = public as $$
begin
  if target_state not in ('sent','failed','unknown') then
    raise exception 'Invalid guide delivery outcome';
  end if;
  update public.ei_guide_deliveries
    set state = target_state, provider_message_id = target_message_id,
        last_error = target_error, updated_at = now()
    where user_id = target_user_id and email_type = target_email_type and recipient = target_recipient
      and attempt_id = target_attempt_id and state = 'sending';
  return found;
end;
$$;
revoke all on function public.finish_ei_guide_delivery(uuid,text,text,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.finish_ei_guide_delivery(uuid,text,text,uuid,text,text,text) to service_role;

-- Prevent an older app version bypassing the recipient ledger during rollout.
-- First-upload confirmation retains its existing one-time claim contract.
create or replace function public.claim_ei_lifecycle_email_once(
  target_user_id uuid, target_email_type text
) returns boolean language plpgsql volatile security definer set search_path = public as $$
declare inserted_id uuid;
begin
  if target_email_type <> 'first_upload_confirmation' or target_email_type is null then
    raise exception using errcode = '22023', message = 'Use the recipient-specific guide delivery ledger';
  end if;
  insert into public.ei_lifecycle_emails(user_id,email_type,sent_count,last_sent_at)
  values(target_user_id,target_email_type,1,now())
  on conflict(user_id,email_type) do nothing returning id into inserted_id;
  return inserted_id is not null;
end;
$$;
