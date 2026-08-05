-- Email Intake review intelligence: owner-scoped body comments, versioned AI
-- summaries, and a per-email chat transcript. Every table is written directly
-- by the authenticated owner's own RLS-scoped session (like ei_annotations
-- and ei_verified_email_addresses), not through a service-role RPC, because
-- each row is a simple single-table write already scoped to auth.uid().
-- Application code additionally verifies the referenced email belongs to the
-- caller before any insert, so a same-user-id row can never be attached to
-- another tenant's email.

create table ei_email_body_comments (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  quoted_text text not null,
  start_offset integer,
  end_offset integer,
  comment_text text not null,
  is_hidden boolean not null default true,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index ei_email_body_comments_email_idx on ei_email_body_comments (email_id, created_at);

alter table ei_email_body_comments enable row level security;

create policy "email_body_comments_select_own" on ei_email_body_comments
  for select using (auth.uid() = user_id);
create policy "email_body_comments_insert_own" on ei_email_body_comments
  for insert with check (auth.uid() = user_id);
create policy "email_body_comments_update_own" on ei_email_body_comments
  for update using (auth.uid() = user_id);

create table ei_email_analyses (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  version integer not null,
  status text not null check (status in ('completed', 'unresolved')),
  output jsonb not null default '{}'::jsonb,
  confidence real,
  instruction_version text not null,
  schema_version text not null,
  task_id text,
  feedback_token text,
  provider_id text,
  model_id text,
  policy_version text,
  unresolved_reason text,
  supersedes_id uuid references ei_email_analyses (id),
  generated_at timestamptz not null,
  created_at timestamptz not null default now()
);

create unique index ei_email_analyses_email_version_idx on ei_email_analyses (email_id, version);
create index ei_email_analyses_email_idx on ei_email_analyses (email_id, created_at);

alter table ei_email_analyses enable row level security;

create policy "email_analyses_select_own" on ei_email_analyses
  for select using (auth.uid() = user_id);
create policy "email_analyses_insert_own" on ei_email_analyses
  for insert with check (auth.uid() = user_id);

create table ei_email_chat_messages (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  suggested_comment_text text,
  ai_task_id text,
  created_at timestamptz not null default now()
);

create index ei_email_chat_messages_email_idx on ei_email_chat_messages (email_id, created_at);

alter table ei_email_chat_messages enable row level security;

create policy "email_chat_messages_select_own" on ei_email_chat_messages
  for select using (auth.uid() = user_id);
create policy "email_chat_messages_insert_own" on ei_email_chat_messages
  for insert with check (auth.uid() = user_id);
