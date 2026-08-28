-- Email Intake: evidence lifecycle (archive/delete), ComPete company
-- recognition signals, and chat "remembered pattern" corrections.

-- ---------------------------------------------------------------------------
-- Archive / delete (soft-delete with a purge window; hard purge is a
-- separate bounded scheduled step, never triggered by a single request)
-- ---------------------------------------------------------------------------

alter table public.ei_emails
  add column archived_at timestamptz,
  add column deleted_at timestamptz,
  add column purge_after timestamptz,
  add column matched_company_id text,
  add column matched_company_name text,
  add column matched_company_confidence real check (
    matched_company_confidence is null or matched_company_confidence between 0 and 1
  ),
  add column matched_company_status text check (
    matched_company_status is null
    or matched_company_status in ('suggested', 'confirmed', 'dismissed')
  ),
  add column matched_company_evidence_id text;

create index ei_emails_archived_idx on public.ei_emails (user_id, archived_at) where archived_at is not null;
create index ei_emails_deleted_idx on public.ei_emails (user_id, deleted_at) where deleted_at is not null;
create index ei_emails_purge_idx on public.ei_emails (purge_after) where deleted_at is not null;
create index ei_emails_matched_company_idx
  on public.ei_emails (user_id, matched_company_status)
  where matched_company_id is not null;

-- ---------------------------------------------------------------------------
-- Chat "remembered pattern" corrections (e.g. "this sender is not really
-- from CtrlPrint"). Applied as prompt context on every future chat/company-
-- match evaluation for the same normalized sender address.
-- ---------------------------------------------------------------------------

create table public.ei_sender_patterns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  sender_email_normalized text not null check (length(sender_email_normalized) between 3 and 320),
  pattern_type text not null check (pattern_type in ('not_company', 'company_override', 'instruction')),
  instruction text not null check (length(instruction) between 1 and 2000),
  source_email_id uuid references public.ei_emails (id) on delete set null,
  source_chat_message_id uuid references public.ei_email_chat_messages (id) on delete set null,
  created_at timestamptz not null default now()
);

create index ei_sender_patterns_user_sender_idx
  on public.ei_sender_patterns (user_id, sender_email_normalized, created_at desc);

alter table public.ei_sender_patterns enable row level security;

create policy "sender_patterns_select_own" on public.ei_sender_patterns
  for select using (auth.uid() = user_id);
create policy "sender_patterns_insert_own" on public.ei_sender_patterns
  for insert with check (auth.uid() = user_id);
create policy "sender_patterns_delete_own" on public.ei_sender_patterns
  for delete using (auth.uid() = user_id);

revoke all on table public.ei_sender_patterns from public, anon;
grant select, insert, delete on table public.ei_sender_patterns to authenticated;
grant all on table public.ei_sender_patterns to service_role;

-- ---------------------------------------------------------------------------
-- Pre-parse "as received" screenshot (Subject/From/Date/body exactly as
-- Postmark delivered them, forwarding wrapper included) — independent of and
-- prior to the derived Phase 4 preview, which renders only the parsed inner
-- message.
-- ---------------------------------------------------------------------------

create table public.ei_raw_email_previews (
  id uuid primary key default gen_random_uuid(),
  ingestion_id uuid not null references public.ei_ingestions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null check (status in ('completed', 'failed')),
  renderer_version text check (renderer_version is null or length(renderer_version) between 1 and 128),
  checksum text check (checksum is null or checksum ~ '^[0-9a-f]{64}$'),
  storage_bucket text not null default 'email-previews' check (storage_bucket = 'email-previews'),
  storage_path text check (storage_path is null or length(storage_path) between 1 and 1024),
  byte_size bigint check (byte_size is null or byte_size >= 0),
  failure_code text check (failure_code is null or length(failure_code) between 1 and 80),
  failure_message_safe text check (failure_message_safe is null or length(failure_message_safe) between 1 and 500),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (ingestion_id),
  check (
    status <> 'completed'
    or (renderer_version is not null and checksum is not null and storage_path is not null and byte_size is not null)
  )
);

create index ei_raw_email_previews_user_idx on public.ei_raw_email_previews (user_id, created_at desc);

create function public.enforce_ei_raw_preview_tenant()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  ingestion_owner uuid;
begin
  select user_id into ingestion_owner
    from public.ei_ingestions
    where id = new.ingestion_id;
  if ingestion_owner is null or ingestion_owner <> new.user_id then
    raise exception using errcode = '23514', message = 'EI_RAW_PREVIEW_TENANT_MISMATCH';
  end if;
  return new;
end;
$$;

create trigger enforce_ei_raw_preview_tenant_before_write
  before insert or update of ingestion_id, user_id on public.ei_raw_email_previews
  for each row execute function public.enforce_ei_raw_preview_tenant();

revoke all on function public.enforce_ei_raw_preview_tenant() from public, anon, authenticated;

alter table public.ei_raw_email_previews enable row level security;

create policy "raw_email_previews_select_own" on public.ei_raw_email_previews
  for select using (auth.uid() = user_id);

revoke all on table public.ei_raw_email_previews from public, anon, authenticated;
grant select on table public.ei_raw_email_previews to authenticated;
grant all on table public.ei_raw_email_previews to service_role;
