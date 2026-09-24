-- Email Intake Step 4: every user correction becomes a labelled example, and
-- a repeated identical correction can be promoted - only after an explicit
-- confirmation - into a remembered link rule that saves the next fetch.
--
-- ei_user_feedback_events is an append-only ledger: it is what the sender
-- profile, the rule suggestions, and the analysis few-shot context are all
-- derived from. It is never updated, so no update policy exists.

create table public.ei_user_feedback_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  event_type text not null check (event_type in (
    'match_confirmed', 'match_rejected', 'not_company', 'field_corrected',
    'link_dismissed', 'link_restored', 'link_category_changed', 'analysis_comment'
  )),
  email_id uuid references public.ei_emails (id) on delete set null,
  sender_email_normalized text check (
    sender_email_normalized is null or length(sender_email_normalized) between 3 and 320
  ),
  sender_domain text check (sender_domain is null or length(sender_domain) between 1 and 253),
  -- What the event is about: a field name, a link id, or a link signature.
  target_ref text check (target_ref is null or length(target_ref) between 1 and 500),
  before_value jsonb,
  after_value jsonb,
  created_at timestamptz not null default now()
);

create index ei_user_feedback_events_sender_idx
  on public.ei_user_feedback_events (user_id, sender_email_normalized, created_at desc);
create index ei_user_feedback_events_type_idx
  on public.ei_user_feedback_events (user_id, event_type, created_at desc);
create index ei_user_feedback_events_email_idx
  on public.ei_user_feedback_events (user_id, email_id, created_at desc);

alter table public.ei_user_feedback_events enable row level security;

create policy "user_feedback_events_select_own" on public.ei_user_feedback_events
  for select using (auth.uid() = user_id);
create policy "user_feedback_events_insert_own" on public.ei_user_feedback_events
  for insert with check (auth.uid() = user_id);

revoke all on table public.ei_user_feedback_events from public, anon;
grant select, insert on table public.ei_user_feedback_events to authenticated;
grant all on table public.ei_user_feedback_events to service_role;

-- ---------------------------------------------------------------------------
-- Remembered link rules. Created only by an explicit user confirmation of a
-- suggestion derived from the ledger above; visible and deletable, never
-- applied silently (the resolve route reports every rule it applied).
-- ---------------------------------------------------------------------------

create table public.ei_sender_link_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  sender_email_normalized text not null check (length(sender_email_normalized) between 3 and 320),
  -- Deterministic host + normalized path + label class, see lib/email-intake/sender-profile.ts.
  link_signature text not null check (length(link_signature) between 1 and 500),
  action text not null check (action in ('dismiss', 'classify')),
  category text check (category is null or category in (
    'tracking', 'unsubscribe', 'unclassified', 'content', 'social', 'utility'
  )),
  description text not null check (length(description) between 1 and 300),
  source_email_id uuid references public.ei_emails (id) on delete set null,
  observation_count integer not null default 0 check (observation_count >= 0),
  applied_count integer not null default 0 check (applied_count >= 0),
  last_applied_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, sender_email_normalized, link_signature, action),
  check (action <> 'classify' or category is not null)
);

create index ei_sender_link_rules_sender_idx
  on public.ei_sender_link_rules (user_id, sender_email_normalized, created_at desc);

alter table public.ei_sender_link_rules enable row level security;

create policy "sender_link_rules_select_own" on public.ei_sender_link_rules
  for select using (auth.uid() = user_id);
create policy "sender_link_rules_insert_own" on public.ei_sender_link_rules
  for insert with check (auth.uid() = user_id);
create policy "sender_link_rules_update_own" on public.ei_sender_link_rules
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "sender_link_rules_delete_own" on public.ei_sender_link_rules
  for delete using (auth.uid() = user_id);

revoke all on table public.ei_sender_link_rules from public, anon;
grant select, insert, update, delete on table public.ei_sender_link_rules to authenticated;
grant all on table public.ei_sender_link_rules to service_role;
