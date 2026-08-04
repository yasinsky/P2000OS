-- Email Intake: permanent personalized capture handles and rejected-attachment
-- audit metadata. The capture domain remains a Postmark/DNS deployment choice.

-- Keep reserved names authoritative in the database. Browser code deliberately
-- delegates this check to set_ei_capture_handle() instead of copying the list.
create table public.ei_reserved_capture_handles (
  handle text primary key check (handle ~ '^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$')
);

insert into public.ei_reserved_capture_handles (handle) values
  ('admin'), ('support'), ('hi'), ('postmaster'), ('security'), ('help'),
  ('billing'), ('root'), ('api'), ('www'), ('noreply'), ('mail'), ('abuse'),
  ('webmaster'), ('info');

revoke all on table public.ei_reserved_capture_handles from public, anon, authenticated;

create table public.ei_capture_handles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  handle text not null check (handle ~ '^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$'),
  status text not null default 'active' check (status in ('active', 'rotated', 'disabled')),
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  disabled_at timestamptz
);

create unique index ei_capture_handles_active_handle_idx
  on public.ei_capture_handles (lower(handle)) where status = 'active';
create unique index ei_capture_handles_active_user_idx
  on public.ei_capture_handles (user_id) where status = 'active';
create index ei_capture_handles_user_status_idx
  on public.ei_capture_handles (user_id, status);

alter table public.ei_capture_handles enable row level security;

create policy "capture_handles_select_own" on public.ei_capture_handles
  for select using (auth.uid() = user_id);
create policy "capture_handles_update_own" on public.ei_capture_handles
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Handles can be changed only through the security-definer RPC below.
revoke insert, update, delete on table public.ei_capture_handles from anon, authenticated;

create function public.set_ei_capture_handle(desired_handle text)
returns setof public.ei_capture_handles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  normalized_handle text := trim(coalesce(desired_handle, ''));
  caller_id uuid := auth.uid();
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'EI_CAPTURE_HANDLE_AUTH_REQUIRED';
  end if;

  if normalized_handle !~ '^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$' then
    raise exception using errcode = 'P0001', message = 'EI_CAPTURE_HANDLE_INVALID';
  end if;

  if exists (
    select 1 from public.ei_reserved_capture_handles reserved
    where reserved.handle = normalized_handle
  ) then
    raise exception using errcode = 'P0001', message = 'EI_CAPTURE_HANDLE_RESERVED';
  end if;

  -- Serialize changes for one account so two concurrent RPCs cannot leave two
  -- active rows. The partial unique indexes remain the final race guard.
  perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 0));

  if exists (
    select 1 from public.ei_capture_handles
    where lower(handle) = normalized_handle and status = 'active' and user_id <> caller_id
  ) then
    raise exception using errcode = 'P0001', message = 'EI_CAPTURE_HANDLE_TAKEN';
  end if;

  if exists (
    select 1 from public.ei_capture_handles
    where user_id = caller_id and handle = normalized_handle and status = 'active'
  ) then
    return query
      select * from public.ei_capture_handles
      where user_id = caller_id and handle = normalized_handle and status = 'active';
    return;
  end if;

  update public.ei_capture_handles
    set status = 'rotated', rotated_at = now(), disabled_at = null
    where user_id = caller_id and status = 'active';

  begin
    return query
      insert into public.ei_capture_handles (user_id, handle, status)
      values (caller_id, normalized_handle, 'active')
      returning *;
  exception when unique_violation then
    raise exception using errcode = 'P0001', message = 'EI_CAPTURE_HANDLE_TAKEN';
  end;
end;
$$;

revoke all on function public.set_ei_capture_handle(text) from public, anon;
grant execute on function public.set_ei_capture_handle(text) to authenticated;

-- Internal signup/backfill helper. Collisions use deterministic -2, -3, ...
-- candidates first, then a UUID-derived fallback that does not depend on email.
create function public.assign_initial_ei_capture_handle(target_user_id uuid, target_email text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  base_handle text;
  candidate text;
  suffix text;
  attempt integer;
begin
  if exists (
    select 1 from public.ei_capture_handles
    where user_id = target_user_id and status = 'active'
  ) then
    return (
      select handle from public.ei_capture_handles
      where user_id = target_user_id and status = 'active' limit 1
    );
  end if;

  base_handle := lower(split_part(coalesce(target_email, ''), '@', 1));
  base_handle := regexp_replace(base_handle, '[^a-z0-9]+', '-', 'g');
  base_handle := trim(both '-' from base_handle);
  base_handle := left(base_handle, 32);
  base_handle := trim(trailing '-' from base_handle);

  if length(base_handle) < 3 or exists (
    select 1 from public.ei_reserved_capture_handles where handle = base_handle
  ) then
    base_handle := 'user-' || left(replace(target_user_id::text, '-', ''), 8);
  end if;

  for attempt in 1..1000 loop
    suffix := case when attempt = 1 then '' else '-' || attempt::text end;
    candidate := left(base_handle, 32 - length(suffix)) || suffix;
    candidate := trim(trailing '-' from candidate);

    if not exists (
      select 1 from public.ei_reserved_capture_handles where handle = candidate
    ) then
      begin
        insert into public.ei_capture_handles (user_id, handle, status)
        values (target_user_id, candidate, 'active');
        return candidate;
      exception when unique_violation then
        -- Concurrent signup claimed it; continue to the next bounded candidate.
      end;
    end if;
  end loop;

  -- The UUID-derived candidate is unique per auth user and remains within the
  -- format/length boundary, so handle collisions cannot make signup fail.
  candidate := 'user-' || replace(target_user_id::text, '-', '');
  candidate := left(candidate, 32);
  insert into public.ei_capture_handles (user_id, handle, status)
  values (target_user_id, candidate, 'active');
  return candidate;
end;
$$;

revoke all on function public.assign_initial_ei_capture_handle(uuid, text) from public, anon, authenticated;

create or replace function public.handle_new_ei_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.ei_profiles (id) values (new.id)
    on conflict (id) do nothing;
  perform public.assign_initial_ei_capture_handle(new.id, new.email);
  return new;
end;
$$;

-- Existing non-production users predate the handle trigger and need addresses.
do $$
declare
  existing_user record;
begin
  for existing_user in select id, email from auth.users loop
    perform public.assign_initial_ei_capture_handle(existing_user.id, existing_user.email);
  end loop;
end;
$$;

drop function if exists public.create_ei_inbound_token();
drop table if exists public.ei_inbound_tokens;

create table public.ei_blocked_attachments (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references public.ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  filename text not null,
  declared_content_type text not null,
  detected_content_type text not null,
  byte_size bigint not null check (byte_size >= 0),
  reason text not null,
  created_at timestamptz not null default now()
);

create index ei_blocked_attachments_email_idx
  on public.ei_blocked_attachments (email_id, created_at);
create index ei_blocked_attachments_user_idx
  on public.ei_blocked_attachments (user_id, created_at);

alter table public.ei_blocked_attachments enable row level security;

create policy "blocked_attachments_select_own" on public.ei_blocked_attachments
  for select using (
    auth.uid() = (
      select user_id from public.ei_emails
      where ei_emails.id = ei_blocked_attachments.email_id
    )
  );

-- Audit rows are processor-owned. There are intentionally no client write policies.
revoke insert, update, delete on table public.ei_blocked_attachments from anon, authenticated;
