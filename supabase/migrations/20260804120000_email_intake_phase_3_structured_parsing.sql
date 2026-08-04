-- Email Intake Phase 3: attachment ledger, parser-run provenance, and
-- low-latency pg_net dispatch for the idempotent processor.

create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

-- ---------------------------------------------------------------------------
-- Attachment preservation ledger and hard storage limits
-- ---------------------------------------------------------------------------

create table ei_attachments (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references ei_emails (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  filename text not null,
  content_type text not null,
  detected_content_type text not null,
  byte_size bigint not null check (byte_size >= 0 and byte_size <= 26214400),
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  storage_bucket text not null default 'attachments' check (storage_bucket = 'attachments'),
  storage_path text not null,
  created_at timestamptz not null default now(),
  unique (email_id, storage_path)
);

create index ei_attachments_email_idx on ei_attachments (email_id, created_at);
create index ei_attachments_user_checksum_idx on ei_attachments (user_id, checksum);

alter table ei_attachments enable row level security;

create policy "attachments_select_own" on ei_attachments
  for select using (
    auth.uid() = (select user_id from ei_emails where ei_emails.id = ei_attachments.email_id)
  );

-- Serialize attachment writes per email and enforce the 50 MiB aggregate
-- boundary even if a future writer bypasses the Edge Function's preflight.
create function public.enforce_ei_attachment_limits()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  existing_bytes bigint;
begin
  if new.byte_size > 26214400 then
    raise exception using errcode = '23514', message = 'EI_ATTACHMENT_FILE_LIMIT_EXCEEDED';
  end if;

  perform 1 from public.ei_emails where id = new.email_id for update;
  select coalesce(sum(byte_size), 0)
    into existing_bytes
    from public.ei_attachments
    where email_id = new.email_id
      and (tg_op = 'INSERT' or id <> old.id)
      and storage_path <> new.storage_path;

  if existing_bytes + new.byte_size > 52428800 then
    raise exception using errcode = '23514', message = 'EI_ATTACHMENT_TOTAL_LIMIT_EXCEEDED';
  end if;
  return new;
end;
$$;

create trigger enforce_ei_attachment_limits_before_write
  before insert or update of byte_size, email_id on ei_attachments
  for each row execute function public.enforce_ei_attachment_limits();

-- A parser attempt is a distinct candidate-producing run. The processor uses
-- a stable {job_id}:{claimed_attempt} key so a repeated write in one attempt
-- is idempotent, while a recovered/re-run attempt retains fresh candidates.
alter table ei_field_candidates add column parser_run_key text;
alter table ei_field_candidates alter column candidate_value_json set default 'null'::jsonb;
create index ei_candidates_parser_run_idx
  on ei_field_candidates (email_id, parser_run_key)
  where parser_run_key is not null;

-- ---------------------------------------------------------------------------
-- Processor dispatch authentication
-- ---------------------------------------------------------------------------

-- Generate the shared dispatcher secret inside Vault so no credential is
-- committed to the repository or copied into browser/function configuration.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'ei_processor_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'ei_processor_secret',
      'Authenticates pg_net email-intake processor dispatch requests.'
    );
  end if;
end;
$$;

create function public.verify_ei_processor_secret(provided_secret text)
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
  where name = 'ei_processor_secret';
$$;

revoke all on function public.verify_ei_processor_secret(text) from public, anon, authenticated;
grant execute on function public.verify_ei_processor_secret(text) to service_role;

-- One statement performs the status guard, attempt increment, and row return.
-- Concurrent invocations receive zero rows after the first claim succeeds.
create function public.claim_ei_processing_job(target_job_id uuid)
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
      and job_type = 'parse_forwarded_email'
      and available_at <= now()
    returning *;
$$;

revoke all on function public.claim_ei_processing_job(uuid) from public, anon, authenticated;
grant execute on function public.claim_ei_processing_job(uuid) to service_role;

-- The existing recovery-cron setup stores the project base URL in Vault. The
-- dispatcher accepts the conventional project_url/supabase_url names so the
-- same non-committed configuration can be reused.
create function public.dispatch_ei_processing_job()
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
    where name = 'ei_processor_secret'
    limit 1;

  if project_url is null or processor_secret is null then
    raise warning 'EI_PROCESSOR_DISPATCH_CONFIGURATION_MISSING job_id=%', new.id;
    return new;
  end if;

  perform net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/email-intake-processor',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-processor-secret', processor_secret
    ),
    body := jsonb_build_object('job_id', new.id),
    timeout_milliseconds := 10000
  );
  return new;
exception when others then
  -- Dispatch must never roll back durable job insertion. The existing recovery
  -- path remains responsible for healing jobs whose processor dies mid-run.
  raise warning 'EI_PROCESSOR_DISPATCH_FAILED job_id=% sqlstate=%', new.id, sqlstate;
  return new;
end;
$$;

revoke all on function public.dispatch_ei_processing_job() from public;

create trigger dispatch_ei_processing_job_after_insert
  after insert on ei_processing_jobs
  for each row
  when (new.status = 'queued' and new.job_type = 'parse_forwarded_email')
  execute function public.dispatch_ei_processing_job();

-- Recovery requeues stalled work with an UPDATE. Redispatch that transition
-- without changing email-intake-recovery itself or turning it into a worker.
create trigger dispatch_ei_processing_job_after_requeue
  after update of status on ei_processing_jobs
  for each row
  when (
    new.status = 'queued'
    and old.status is distinct from new.status
    and new.job_type = 'parse_forwarded_email'
  )
  execute function public.dispatch_ei_processing_job();
