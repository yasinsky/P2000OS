-- Email Intake lifecycle emails: a small owner-scoped ledger recording which
-- triggered/manual outbound emails have been sent, so sends stay idempotent
-- without a new polling job. Two RPCs give callers an atomic "claim before
-- send" check; both are service-role-only since triggers run from the
-- Postmark-authenticated processor and service-role Next.js routes, never
-- directly from client code.

create table public.ei_lifecycle_emails (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  email_type text not null check (email_type in (
    'post_verification_guide',
    'manual_guide_request',
    'first_upload_confirmation',
    'half_needs_review_nudge'
  )),
  sent_count integer not null default 0,
  last_sent_at timestamptz,
  -- Only meaningful for 'half_needs_review_nudge': whether the user's
  -- needs-review ratio was at/above 50% at the last evaluation, so a nudge
  -- can fire again on a later crossing without resending while still above.
  above_threshold boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, email_type)
);

create index ei_lifecycle_emails_user_idx on public.ei_lifecycle_emails (user_id, email_type);

alter table public.ei_lifecycle_emails enable row level security;

create policy "lifecycle_emails_select_own" on public.ei_lifecycle_emails
  for select using (auth.uid() = user_id);

revoke all on table public.ei_lifecycle_emails from public, anon, authenticated;
grant select on table public.ei_lifecycle_emails to authenticated;

-- Atomically claims a strictly one-time email type: returns true exactly once
-- per (user, email_type), on the caller that wins the insert race.
create function public.claim_ei_lifecycle_email_once(
  target_user_id uuid,
  target_email_type text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  inserted_id uuid;
begin
  if target_email_type not in ('post_verification_guide', 'manual_guide_request', 'first_upload_confirmation') then
    raise exception using errcode = '22023', message = 'EI_LIFECYCLE_EMAIL_TYPE_NOT_ONE_TIME';
  end if;

  insert into public.ei_lifecycle_emails (user_id, email_type, sent_count, last_sent_at)
  values (target_user_id, target_email_type, 1, now())
  on conflict (user_id, email_type) do nothing
  returning id into inserted_id;

  return inserted_id is not null;
end;
$$;

revoke all on function public.claim_ei_lifecycle_email_once(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_ei_lifecycle_email_once(uuid, text) to service_role;

-- Atomically claims the resettable half-needs-review nudge: returns true only
-- on the transition from below-threshold (or no row yet) to at/above 50%, and
-- otherwise just records the current ratio so a later crossing can fire again.
create function public.claim_ei_lifecycle_nudge(
  target_user_id uuid,
  target_above_threshold boolean
)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  existing_above boolean;
  row_found boolean;
  should_send boolean := false;
begin
  select above_threshold into existing_above
  from public.ei_lifecycle_emails
  where user_id = target_user_id and email_type = 'half_needs_review_nudge'
  for update;
  row_found := found;

  if not row_found then
    insert into public.ei_lifecycle_emails (user_id, email_type, sent_count, last_sent_at, above_threshold)
    values (
      target_user_id,
      'half_needs_review_nudge',
      case when target_above_threshold then 1 else 0 end,
      case when target_above_threshold then now() else null end,
      target_above_threshold
    );
    should_send := target_above_threshold;
  elsif target_above_threshold and not coalesce(existing_above, false) then
    update public.ei_lifecycle_emails
      set above_threshold = true, sent_count = sent_count + 1, last_sent_at = now(), updated_at = now()
      where user_id = target_user_id and email_type = 'half_needs_review_nudge';
    should_send := true;
  elsif not target_above_threshold and coalesce(existing_above, false) then
    update public.ei_lifecycle_emails
      set above_threshold = false, updated_at = now()
      where user_id = target_user_id and email_type = 'half_needs_review_nudge';
  end if;

  return should_send;
end;
$$;

revoke all on function public.claim_ei_lifecycle_nudge(uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_ei_lifecycle_nudge(uuid, boolean) to service_role;
