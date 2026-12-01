-- Capture tags: a per-workstream, expiring token carried in the capture address
-- ({handle}.{suffix}+{token}@{domain}). Vendors send their download emails from their own domain, which the
-- verified-sender rule would quarantine. A valid, unexpired tag owned by the same user is the proof that the
-- owner asked for this mail, so the inbound function accepts it. Tags are created and revoked only through
-- the security-definer functions below; clients cannot write the table.

create table public.ei_capture_tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token text not null check (token ~ '^[a-z0-9]{16,32}$'),
  -- The application's workstream this tag belongs to. Opaque to this database.
  workstream_ref text not null,
  -- Shown to the person; the token, not the domain, is what authorises mail.
  expected_sender_domains text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'revoked', 'expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create unique index ei_capture_tags_token_idx on public.ei_capture_tags (token);
create index ei_capture_tags_user_status_idx on public.ei_capture_tags (user_id, status);
create unique index ei_capture_tags_active_workstream_idx
  on public.ei_capture_tags (user_id, workstream_ref) where status = 'active';

alter table public.ei_capture_tags enable row level security;

create policy "capture_tags_select_own" on public.ei_capture_tags
  for select using (auth.uid() = user_id);

revoke all on table public.ei_capture_tags from public, anon, authenticated;
grant select on table public.ei_capture_tags to authenticated;
grant all on table public.ei_capture_tags to service_role;

-- Mail accepted through a tag points back at it, so a workstream finds its arrivals.
alter table public.ei_ingestions add column capture_tag_id uuid references public.ei_capture_tags (id);
create index ei_ingestions_capture_tag_idx on public.ei_ingestions (capture_tag_id) where capture_tag_id is not null;

create function public.create_ei_capture_tag(
  p_workstream_ref text,
  p_expected_sender_domains text[] default '{}',
  p_ttl_days integer default 30
)
returns setof public.ei_capture_tags
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  caller_id uuid := auth.uid();
  new_token text;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'EI_CAPTURE_TAG_AUTH_REQUIRED';
  end if;
  if coalesce(trim(p_workstream_ref), '') = '' then
    raise exception using errcode = 'P0001', message = 'EI_CAPTURE_TAG_REF_REQUIRED';
  end if;
  -- The address must exist before a tag can be added to it.
  if not exists (select 1 from public.ei_capture_handles where user_id = caller_id and status = 'active') then
    raise exception using errcode = 'P0001', message = 'EI_CAPTURE_HANDLE_MISSING';
  end if;

  update public.ei_capture_tags
     set status = 'revoked', revoked_at = now()
   where user_id = caller_id and workstream_ref = p_workstream_ref and status = 'active';

  new_token := substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);

  return query
    insert into public.ei_capture_tags (user_id, token, workstream_ref, expected_sender_domains, expires_at)
    values (
      caller_id, new_token, p_workstream_ref,
      coalesce(p_expected_sender_domains, '{}'),
      now() + make_interval(days => greatest(1, least(coalesce(p_ttl_days, 30), 60)))
    )
    returning *;
end;
$$;

create function public.revoke_ei_capture_tag(p_workstream_ref text)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  caller_id uuid := auth.uid();
  revoked integer;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'EI_CAPTURE_TAG_AUTH_REQUIRED';
  end if;
  update public.ei_capture_tags
     set status = 'revoked', revoked_at = now()
   where user_id = caller_id and workstream_ref = p_workstream_ref and status = 'active';
  get diagnostics revoked = row_count;
  return revoked;
end;
$$;

revoke all on function public.create_ei_capture_tag(text, text[], integer) from public, anon;
revoke all on function public.revoke_ei_capture_tag(text) from public, anon;
grant execute on function public.create_ei_capture_tag(text, text[], integer) to authenticated;
grant execute on function public.revoke_ei_capture_tag(text) to authenticated;
