-- Sequence 1 of D2 (Richer Email Evidence via Link Capture): every link found
-- in a preserved email, extracted deterministically and classified by shape
-- alone (tracking / unsubscribe / unclassified). No live outbound fetch yet
-- -- resolved_url and the wider category set land in Sequence 2. Append-only:
-- rows are inserted once per email during ingestion and never updated, so
-- (per the lesson in 20260916120000_email_intake_emails_owner_update_policy.sql)
-- there is deliberately no UPDATE/DELETE policy.

create table public.ei_email_link_evidence (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references public.ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  raw_url text not null,
  resolved_url text,
  category text not null default 'unclassified' check (category in ('tracking', 'unsubscribe', 'unclassified')),
  label text,
  position integer not null,
  created_at timestamptz not null default now()
);

create index ei_email_link_evidence_email_idx
  on public.ei_email_link_evidence (email_id, position);

alter table public.ei_email_link_evidence enable row level security;

create policy "email_link_evidence_select_own" on public.ei_email_link_evidence
  for select using (auth.uid() = user_id);
create policy "email_link_evidence_insert_own" on public.ei_email_link_evidence
  for insert with check (auth.uid() = user_id);

revoke all on table public.ei_email_link_evidence from public, anon;
grant select, insert on table public.ei_email_link_evidence to authenticated;
grant all on table public.ei_email_link_evidence to service_role;
