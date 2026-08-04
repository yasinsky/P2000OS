-- One-time verification tokens for proving ownership of a forwarding address
-- via a Postmark-sent email link. Separate from ei_inbound_tokens (which
-- authenticate inbound mail, not prove sender ownership).

create table ei_email_verifications (
  id uuid primary key default gen_random_uuid(),
  verified_address_id uuid not null references ei_verified_email_addresses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index ei_email_verifications_token_idx on ei_email_verifications (token_hash);
create index ei_email_verifications_address_idx on ei_email_verifications (verified_address_id, created_at);

alter table ei_email_verifications enable row level security;

create policy "email_verifications_select_own" on ei_email_verifications
  for select using (auth.uid() = user_id);
create policy "email_verifications_insert_own" on ei_email_verifications
  for insert with check (auth.uid() = user_id);
create policy "email_verifications_update_own" on ei_email_verifications
  for update using (auth.uid() = user_id);
