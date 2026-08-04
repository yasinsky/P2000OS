-- Email Intake: tenancy + ported ei_* schema (Postgres/Supabase adapter for the
-- D1 schema in drizzle/0011_email_intake_foundation.sql). Table names and shape
-- are kept aligned with the existing release so both stores describe the same
-- domain; new tenancy tables (profiles, verified addresses, inbound tokens) are
-- additive for app-owned Supabase Auth multi-tenancy.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Tenancy
-- ---------------------------------------------------------------------------

create table ei_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table ei_profiles enable row level security;

create policy "profiles_select_own" on ei_profiles
  for select using (auth.uid() = id);
create policy "profiles_update_own" on ei_profiles
  for update using (auth.uid() = id);

-- Auto-create a profile row when a new Supabase Auth user is created.
create function public.handle_new_ei_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.ei_profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created_ei_profile
  after insert on auth.users
  for each row execute function public.handle_new_ei_user();

create table ei_verified_email_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  email_raw text not null,
  email_normalized text not null,
  is_verified boolean not null default false,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  disabled_at timestamptz
);

-- Only one active (not disabled) verified address per normalized email overall,
-- so a sender can't be simultaneously claimed by two tenants.
create unique index ei_verified_addresses_active_idx
  on ei_verified_email_addresses (email_normalized)
  where disabled_at is null;

create index ei_verified_addresses_user_idx
  on ei_verified_email_addresses (user_id);

alter table ei_verified_email_addresses enable row level security;

create policy "verified_addresses_select_own" on ei_verified_email_addresses
  for select using (auth.uid() = user_id);
create policy "verified_addresses_insert_own" on ei_verified_email_addresses
  for insert with check (auth.uid() = user_id);
create policy "verified_addresses_update_own" on ei_verified_email_addresses
  for update using (auth.uid() = user_id);
create policy "verified_addresses_delete_own" on ei_verified_email_addresses
  for delete using (auth.uid() = user_id);

create table ei_inbound_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null,
  token_hint text not null,
  status text not null default 'active' check (status in ('active', 'rotated', 'disabled')),
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  disabled_at timestamptz
);

create unique index ei_inbound_tokens_hash_idx on ei_inbound_tokens (token_hash);
create index ei_inbound_tokens_user_idx on ei_inbound_tokens (user_id, status);

alter table ei_inbound_tokens enable row level security;

-- Token rows never expose token_hash usefully to the client (it's a hash), but
-- still scope all access to the owning user; issuance happens via RPC below.
create policy "inbound_tokens_select_own" on ei_inbound_tokens
  for select using (auth.uid() = user_id);
create policy "inbound_tokens_update_own" on ei_inbound_tokens
  for update using (auth.uid() = user_id);

-- Issues a new active inbound token for the calling user, disabling any prior
-- active token. Returns the raw token once; only its hash and hint persist.
create function public.create_ei_inbound_token()
returns table (id uuid, token text, token_hint text)
language plpgsql
security definer set search_path = public
as $$
declare
  new_token text := encode(gen_random_bytes(24), 'hex');
  new_hint text := right(new_token, 4);
  new_id uuid;
begin
  update ei_inbound_tokens
    set status = 'rotated', rotated_at = now()
    where user_id = auth.uid() and status = 'active';

  insert into ei_inbound_tokens (user_id, token_hash, token_hint, status)
    values (auth.uid(), encode(digest(new_token, 'sha256'), 'hex'), new_hint, 'active')
    returning ei_inbound_tokens.id into new_id;

  return query select new_id, new_token, new_hint;
end;
$$;

revoke all on function public.create_ei_inbound_token() from public;
grant execute on function public.create_ei_inbound_token() to authenticated;

-- ---------------------------------------------------------------------------
-- Ported email intake domain (see drizzle/0011_email_intake_foundation.sql)
-- ---------------------------------------------------------------------------

create table ei_ingestions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  source_type text not null check (source_type in ('manual_forward', 'postmark')),
  postmark_message_id text,
  postmark_mailbox_hash text,
  inbound_recipient text not null,
  forwarding_sender_raw text not null,
  forwarding_sender_normalized text not null,
  source_checksum text not null,
  source_bytes integer not null check (source_bytes >= 0),
  raw_eml_bucket text,
  raw_eml_path text,
  postmark_payload_bucket text,
  postmark_payload_path text,
  received_at timestamptz not null,
  status text not null check (
    status in ('received', 'preserved', 'queued', 'processing', 'needs_review', 'quarantined', 'processed', 'duplicate', 'failed')
  ),
  quarantine_reason text,
  failure_code text,
  failure_message_safe text,
  processing_attempts integer not null default 0,
  last_processing_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Idempotency: a given Postmark message can only ever create one ingestion.
create unique index ei_ingestions_postmark_message_idx
  on ei_ingestions (postmark_message_id)
  where postmark_message_id is not null;
create unique index ei_ingestions_user_source_idx
  on ei_ingestions (user_id, source_checksum)
  where user_id is not null;
create index ei_ingestions_status_idx on ei_ingestions (user_id, status, received_at);

alter table ei_ingestions enable row level security;

create policy "ingestions_select_own" on ei_ingestions
  for select using (auth.uid() = user_id);

create table ei_emails (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  ingestion_id uuid not null references ei_ingestions (id),
  original_message_id text,
  subject_raw text,
  subject_normalized text,
  sent_at timestamptz,
  received_at timestamptz not null,
  original_sender_name text,
  original_sender_email_raw text,
  original_sender_email_normalized text,
  body_text text,
  body_content_hash text not null,
  deduplication_fingerprint text not null,
  parsing_status text not null check (
    parsing_status in ('processed', 'needs_review', 'quarantined', 'duplicate', 'failed')
  ),
  overall_confidence real not null check (overall_confidence between 0 and 1),
  duplicate_of_email_id uuid references ei_emails (id),
  has_attachments boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index ei_emails_ingestion_idx on ei_emails (ingestion_id);
create index ei_emails_fingerprint_idx on ei_emails (user_id, deduplication_fingerprint);
create index ei_emails_status_idx on ei_emails (user_id, parsing_status, received_at);
create index ei_emails_sender_idx on ei_emails (user_id, original_sender_email_normalized, sent_at);

alter table ei_emails enable row level security;

create policy "emails_select_own" on ei_emails
  for select using (auth.uid() = user_id);

create table ei_participants (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references ei_emails (id),
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('from', 'to', 'cc', 'bcc', 'reply_to', 'forwarded_by')),
  display_name text,
  email_raw text not null,
  email_normalized text not null,
  "position" integer not null,
  confidence real not null check (confidence between 0 and 1),
  source text not null,
  created_at timestamptz not null default now()
);

create index ei_participants_email_idx on ei_participants (email_id, role, "position");

alter table ei_participants enable row level security;

create policy "participants_select_own" on ei_participants
  for select using (auth.uid() = user_id);

create table ei_annotations (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references ei_emails (id),
  user_id uuid not null references auth.users (id) on delete cascade,
  note_text text not null,
  note_content_hash text not null,
  source text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index ei_annotations_email_idx on ei_annotations (email_id, created_at);

alter table ei_annotations enable row level security;

create policy "annotations_select_own" on ei_annotations
  for select using (auth.uid() = user_id);

create table ei_field_candidates (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references ei_emails (id),
  field_name text not null,
  candidate_value_json jsonb not null,
  confidence real not null check (confidence between 0 and 1),
  source text not null,
  is_selected boolean not null default false,
  created_at timestamptz not null default now()
);

create index ei_candidates_email_idx on ei_field_candidates (email_id, field_name, is_selected);

alter table ei_field_candidates enable row level security;

create policy "candidates_select_own" on ei_field_candidates
  for select using (
    auth.uid() = (select user_id from ei_emails where ei_emails.id = ei_field_candidates.email_id)
  );

create table ei_corrections (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references ei_emails (id),
  user_id uuid not null references auth.users (id) on delete cascade,
  field_name text not null,
  old_value_json jsonb not null,
  new_value_json jsonb not null,
  reason text,
  created_at timestamptz not null default now()
);

create index ei_corrections_email_idx on ei_corrections (email_id, created_at);

alter table ei_corrections enable row level security;

create policy "corrections_select_own" on ei_corrections
  for select using (auth.uid() = user_id);
create policy "corrections_insert_own" on ei_corrections
  for insert with check (auth.uid() = user_id);

create table ei_processing_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  email_id uuid references ei_emails (id),
  ingestion_id uuid not null references ei_ingestions (id),
  job_type text not null,
  status text not null check (status in ('queued', 'processing', 'completed', 'failed', 'dead_letter')),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  available_at timestamptz not null,
  started_at timestamptz,
  completed_at timestamptz,
  failure_code text,
  failure_message_safe text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index ei_jobs_status_idx on ei_processing_jobs (status, available_at);

alter table ei_processing_jobs enable row level security;

create policy "jobs_select_own" on ei_processing_jobs
  for select using (auth.uid() = user_id);

create table ei_collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index ei_collections_user_name_idx on ei_collections (user_id, name);

alter table ei_collections enable row level security;

create policy "collections_all_own" on ei_collections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table ei_collection_emails (
  collection_id uuid not null references ei_collections (id),
  email_id uuid not null references ei_emails (id),
  added_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  primary key (collection_id, email_id)
);

alter table ei_collection_emails enable row level security;

create policy "collection_emails_select_own" on ei_collection_emails
  for select using (
    auth.uid() = (select user_id from ei_collections where ei_collections.id = ei_collection_emails.collection_id)
  );
create policy "collection_emails_insert_own" on ei_collection_emails
  for insert with check (
    auth.uid() = (select user_id from ei_collections where ei_collections.id = ei_collection_emails.collection_id)
  );
create policy "collection_emails_delete_own" on ei_collection_emails
  for delete using (
    auth.uid() = (select user_id from ei_collections where ei_collections.id = ei_collection_emails.collection_id)
  );
