-- Cloudflare Access -> Supabase Auth identity bridge.
--
-- This migration is intentionally schema-only: it does not enroll an Access
-- identity, create an Auth user, or alter any existing Email Intake ownership.
-- Enrollment is an explicit administrative insert keyed by the verified
-- Access (issuer, subject) pair and the existing auth.users UUID.

create schema if not exists private;

revoke all on schema private from public, anon, authenticated, service_role;

create table private.cloudflare_access_supabase_identities (
  access_issuer text not null,
  access_subject text not null,
  supabase_user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (access_issuer, access_subject),
  unique (supabase_user_id),
  constraint cloudflare_access_identity_issuer_check check (
    length(access_issuer) between 1 and 512
    and access_issuer = btrim(access_issuer)
  ),
  constraint cloudflare_access_identity_subject_check check (
    length(access_subject) between 1 and 512
    and access_subject = btrim(access_subject)
  )
);

alter table private.cloudflare_access_supabase_identities enable row level security;

revoke all on table private.cloudflare_access_supabase_identities
  from public, anon, authenticated, service_role;

comment on table private.cloudflare_access_supabase_identities is
  'Administrative one-to-one mapping from verified Cloudflare Access iss+sub to an existing auth.users UUID; never resolve authorization by email.';

create function public.resolve_cloudflare_access_owner(
  p_issuer text,
  p_subject text
)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select mapping.supabase_user_id
  from private.cloudflare_access_supabase_identities as mapping
  inner join auth.users as owner
    on owner.id = mapping.supabase_user_id
  where mapping.access_issuer = p_issuer
    and mapping.access_subject = p_subject
    and p_issuer is not null
    and p_subject is not null
    and length(p_issuer) between 1 and 512
    and length(p_subject) between 1 and 512
  limit 1;
$$;

revoke all on function public.resolve_cloudflare_access_owner(text, text)
  from public, anon, authenticated;
grant execute on function public.resolve_cloudflare_access_owner(text, text)
  to service_role;

comment on function public.resolve_cloudflare_access_owner(text, text) is
  'Dedicated bridge resolver only. Returns an existing Auth owner UUID for an exact Access iss+sub mapping, or null; never accepts email.';
