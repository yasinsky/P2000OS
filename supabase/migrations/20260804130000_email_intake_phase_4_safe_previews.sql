-- Email Intake Phase 4: private, versioned safe-preview generations and
-- independently dispatched durable preview work.

create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

create table public.ei_preview_generations (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references public.ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  generation_version text not null check (
    generation_version ~ '^[a-z0-9][a-z0-9._-]{0,63}$'
  ),
  source_content_checksum text not null check (
    source_content_checksum ~ '^[0-9a-f]{64}$'
  ),
  status text not null check (status in ('processing', 'partial', 'completed', 'failed')),
  renderer_version text check (
    renderer_version is null or (length(renderer_version) between 1 and 128)
  ),
  width_px integer not null default 1200 check (width_px = 1200),
  height_px integer not null default 1600 check (height_px = 1600),
  failure_code text check (failure_code is null or length(failure_code) between 1 and 80),
  failure_message_safe text check (
    failure_message_safe is null or length(failure_message_safe) between 1 and 500
  ),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (email_id, generation_version, source_content_checksum),
  check (
    status <> 'completed'
    or (
      renderer_version is not null
      and completed_at is not null
      and failure_code is null
      and failure_message_safe is null
    )
  )
);

create index ei_preview_generations_user_status_idx
  on public.ei_preview_generations (user_id, status, updated_at desc);
create index ei_preview_generations_email_current_idx
  on public.ei_preview_generations (email_id, generation_version, created_at desc);

create table public.ei_preview_artifacts (
  id uuid primary key default gen_random_uuid(),
  preview_generation_id uuid not null references public.ei_preview_generations (id) on delete cascade,
  email_id uuid not null references public.ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  artifact_type text not null check (artifact_type in ('sanitized_html', 'record_png')),
  content_type text not null,
  storage_bucket text not null default 'email-previews' check (storage_bucket = 'email-previews'),
  storage_path text not null check (length(storage_path) between 1 and 1024),
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  byte_size bigint not null check (byte_size >= 0),
  width_px integer,
  height_px integer,
  created_at timestamptz not null default now(),
  unique (preview_generation_id, artifact_type),
  unique (storage_bucket, storage_path),
  check (
    (
      artifact_type = 'sanitized_html'
      and content_type = 'text/html; charset=utf-8'
      and byte_size <= 2097152
      and width_px is null
      and height_px is null
    )
    or
    (
      artifact_type = 'record_png'
      and content_type = 'image/png'
      and byte_size <= 8388608
      and width_px = 1200
      and height_px = 1600
    )
  )
);

create index ei_preview_artifacts_email_idx
  on public.ei_preview_artifacts (email_id, artifact_type, created_at desc);
create index ei_preview_artifacts_user_idx
  on public.ei_preview_artifacts (user_id, created_at desc);

create function public.enforce_ei_preview_generation_tenant()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  email_owner uuid;
begin
  select user_id into email_owner
    from public.ei_emails
    where id = new.email_id;
  if email_owner is null or email_owner <> new.user_id then
    raise exception using errcode = '23514', message = 'EI_PREVIEW_GENERATION_TENANT_MISMATCH';
  end if;
  return new;
end;
$$;

create trigger enforce_ei_preview_generation_tenant_before_write
  before insert or update of email_id, user_id on public.ei_preview_generations
  for each row execute function public.enforce_ei_preview_generation_tenant();

create function public.enforce_ei_preview_generation_completion()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  html_count integer;
  png_count integer;
begin
  if new.status = 'completed' then
    select
      count(*) filter (where artifact_type = 'sanitized_html'),
      count(*) filter (where artifact_type = 'record_png')
      into html_count, png_count
      from public.ei_preview_artifacts
      where preview_generation_id = new.id;
    if html_count <> 1 or png_count <> 1 then
      raise exception using errcode = '23514', message = 'EI_PREVIEW_GENERATION_ARTIFACT_PAIR_INCOMPLETE';
    end if;
  end if;
  return new;
end;
$$;

create trigger enforce_ei_preview_generation_completion_before_write
  before insert or update of status, renderer_version, completed_at
  on public.ei_preview_generations
  for each row execute function public.enforce_ei_preview_generation_completion();

create function public.enforce_ei_preview_artifact_consistency()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  parent_email_id uuid;
  parent_user_id uuid;
  parent_width integer;
  parent_height integer;
  parent_generation_version text;
  parent_source_checksum text;
  expected_path text;
begin
  select email_id, user_id, width_px, height_px, generation_version, source_content_checksum
    into parent_email_id, parent_user_id, parent_width, parent_height,
      parent_generation_version, parent_source_checksum
    from public.ei_preview_generations
    where id = new.preview_generation_id
    for key share;
  if parent_email_id is null
    or parent_email_id <> new.email_id
    or parent_user_id <> new.user_id then
    raise exception using errcode = '23514', message = 'EI_PREVIEW_ARTIFACT_TENANT_MISMATCH';
  end if;
  if new.artifact_type = 'record_png'
    and (new.width_px <> parent_width or new.height_px <> parent_height) then
    raise exception using errcode = '23514', message = 'EI_PREVIEW_ARTIFACT_DIMENSION_MISMATCH';
  end if;
  expected_path := new.user_id::text || '/' || new.email_id::text || '/'
    || parent_generation_version || '/' || parent_source_checksum || '/'
    || case new.artifact_type
      when 'sanitized_html' then 'sanitized-' || new.checksum || '.html'
      else 'record-' || new.checksum || '.png'
    end;
  if new.storage_path <> expected_path then
    raise exception using errcode = '23514', message = 'EI_PREVIEW_ARTIFACT_PATH_TENANT_MISMATCH';
  end if;
  return new;
end;
$$;

create trigger enforce_ei_preview_artifact_consistency_before_write
  before insert or update on public.ei_preview_artifacts
  for each row execute function public.enforce_ei_preview_artifact_consistency();

create function public.prevent_ei_preview_artifact_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception using errcode = '55000', message = 'EI_PREVIEW_ARTIFACT_IMMUTABLE';
end;
$$;

create trigger prevent_ei_preview_artifact_update
  before update on public.ei_preview_artifacts
  for each row execute function public.prevent_ei_preview_artifact_update();

revoke all on function public.enforce_ei_preview_generation_tenant() from public, anon, authenticated;
revoke all on function public.enforce_ei_preview_generation_completion() from public, anon, authenticated;
revoke all on function public.enforce_ei_preview_artifact_consistency() from public, anon, authenticated;
revoke all on function public.prevent_ei_preview_artifact_update() from public, anon, authenticated;

alter table public.ei_preview_generations enable row level security;
alter table public.ei_preview_artifacts enable row level security;

create policy "preview_generations_select_own" on public.ei_preview_generations
  for select using (
    auth.uid() = user_id
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_preview_generations.email_id
        and ei_emails.user_id = auth.uid()
    )
  );

create policy "preview_artifacts_select_own" on public.ei_preview_artifacts
  for select using (
    auth.uid() = user_id
    and exists (
      select 1 from public.ei_emails
      where ei_emails.id = ei_preview_artifacts.email_id
        and ei_emails.user_id = auth.uid()
    )
  );

revoke all on table public.ei_preview_generations from public, anon, authenticated;
revoke all on table public.ei_preview_artifacts from public, anon, authenticated;
grant select on table public.ei_preview_generations to authenticated;
grant select on table public.ei_preview_artifacts to authenticated;
grant all on table public.ei_preview_generations to service_role;
grant all on table public.ei_preview_artifacts to service_role;

alter table public.ei_processing_jobs
  add column preview_generation_version text,
  add column preview_source_checksum text;

alter table public.ei_processing_jobs
  add constraint ei_processing_jobs_preview_metadata_check check (
    (
      job_type = 'generate_email_preview'
      and email_id is not null
      and preview_generation_version ~ '^[a-z0-9][a-z0-9._-]{0,63}$'
      and preview_source_checksum ~ '^[0-9a-f]{64}$'
    )
    or
    (
      job_type <> 'generate_email_preview'
      and preview_generation_version is null
      and preview_source_checksum is null
    )
  );

create unique index ei_preview_jobs_one_active_per_email_idx
  on public.ei_processing_jobs (email_id)
  where job_type = 'generate_email_preview'
    and status in ('queued', 'processing');

create index ei_preview_jobs_source_idx
  on public.ei_processing_jobs (
    email_id,
    preview_generation_version,
    preview_source_checksum,
    created_at desc
  )
  where job_type = 'generate_email_preview';

create function public.enqueue_ei_preview_job(
  target_email_id uuid,
  target_source_checksum text,
  allow_failed_retry boolean default false
)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  email_row public.ei_emails%rowtype;
  active_job_id uuid;
  prior_generation_status text;
  prior_terminal_job_status text;
  new_job_id uuid;
begin
  if target_source_checksum !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'EI_PREVIEW_SOURCE_CHECKSUM_INVALID';
  end if;

  select * into email_row
    from public.ei_emails
    where id = target_email_id
    for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'EI_PREVIEW_EMAIL_NOT_FOUND';
  end if;

  select id into active_job_id
    from public.ei_processing_jobs
    where email_id = target_email_id
      and job_type = 'generate_email_preview'
      and status in ('queued', 'processing')
    order by created_at desc
    limit 1;
  if active_job_id is not null then
    return active_job_id;
  end if;

  select status into prior_generation_status
    from public.ei_preview_generations
    where email_id = target_email_id
      and generation_version = 'safe-preview-v1'
      and source_content_checksum = target_source_checksum
    order by created_at desc
    limit 1;
  if prior_generation_status is not null
    and not (allow_failed_retry and prior_generation_status = 'failed') then
    return null;
  end if;

  select status into prior_terminal_job_status
    from public.ei_processing_jobs
    where email_id = target_email_id
      and job_type = 'generate_email_preview'
      and preview_generation_version = 'safe-preview-v1'
      and preview_source_checksum = target_source_checksum
      and status in ('failed', 'dead_letter')
    order by created_at desc
    limit 1;
  if prior_terminal_job_status is not null and not allow_failed_retry then
    return null;
  end if;

  new_job_id := gen_random_uuid();
  insert into public.ei_processing_jobs (
    id,
    user_id,
    email_id,
    ingestion_id,
    job_type,
    status,
    attempts,
    max_attempts,
    available_at,
    preview_generation_version,
    preview_source_checksum
  ) values (
    new_job_id,
    email_row.user_id,
    email_row.id,
    email_row.ingestion_id,
    'generate_email_preview',
    'queued',
    0,
    3,
    now(),
    'safe-preview-v1',
    target_source_checksum
  );
  return new_job_id;
exception when unique_violation then
  select id into active_job_id
    from public.ei_processing_jobs
    where email_id = target_email_id
      and job_type = 'generate_email_preview'
      and status in ('queued', 'processing')
    order by created_at desc
    limit 1;
  return active_job_id;
end;
$$;

revoke all on function public.enqueue_ei_preview_job(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.enqueue_ei_preview_job(uuid, text, boolean) to service_role;

create function public.claim_ei_preview_job(target_job_id uuid)
returns setof public.ei_processing_jobs
language sql
volatile
security definer
set search_path = public
as $$
  update public.ei_processing_jobs
    set status = 'processing',
        started_at = now(),
        completed_at = null,
        attempts = attempts + 1,
        failure_code = null,
        failure_message_safe = null,
        updated_at = now()
    where id = target_job_id
      and status = 'queued'
      and job_type = 'generate_email_preview'
      and available_at <= now()
    returning *;
$$;

revoke all on function public.claim_ei_preview_job(uuid) from public, anon, authenticated;
grant execute on function public.claim_ei_preview_job(uuid) to service_role;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'ei_preview_processor_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'ei_preview_processor_secret',
      'Authenticates pg_net email preview processor dispatch requests.'
    );
  end if;
end;
$$;

create function public.verify_ei_preview_processor_secret(provided_secret text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions, vault
as $$
  select coalesce(bool_or(
    extensions.digest(decrypted_secret, 'sha256') =
    extensions.digest(coalesce(provided_secret, ''), 'sha256')
  ), false)
  from vault.decrypted_secrets
  where name = 'ei_preview_processor_secret';
$$;

revoke all on function public.verify_ei_preview_processor_secret(text) from public, anon, authenticated;
grant execute on function public.verify_ei_preview_processor_secret(text) to service_role;

create function public.dispatch_ei_preview_job()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, net, vault
as $$
declare
  project_url text;
  processor_secret text;
begin
  select decrypted_secret
    into project_url
    from vault.decrypted_secrets
    where name in ('project_url', 'supabase_url')
    order by case name when 'project_url' then 0 else 1 end
    limit 1;

  select decrypted_secret
    into processor_secret
    from vault.decrypted_secrets
    where name = 'ei_preview_processor_secret'
    limit 1;

  if project_url is null or processor_secret is null then
    raise warning 'EI_PREVIEW_DISPATCH_CONFIGURATION_MISSING job_id=%', new.id;
    return new;
  end if;

  perform net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/email-intake-preview-processor',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-preview-processor-secret', processor_secret
    ),
    body := jsonb_build_object('job_id', new.id),
    timeout_milliseconds := 10000
  );
  return new;
exception when others then
  raise warning 'EI_PREVIEW_DISPATCH_FAILED job_id=% sqlstate=%', new.id, sqlstate;
  return new;
end;
$$;

revoke all on function public.dispatch_ei_preview_job() from public;

create trigger dispatch_ei_preview_job_after_insert
  after insert on public.ei_processing_jobs
  for each row
  when (new.status = 'queued' and new.job_type = 'generate_email_preview')
  execute function public.dispatch_ei_preview_job();

create trigger dispatch_ei_preview_job_after_requeue
  after update of status, available_at on public.ei_processing_jobs
  for each row
  when (
    new.status = 'queued'
    and new.job_type = 'generate_email_preview'
    and (
      old.status is distinct from new.status
      or old.available_at is distinct from new.available_at
    )
  )
  execute function public.dispatch_ei_preview_job();
