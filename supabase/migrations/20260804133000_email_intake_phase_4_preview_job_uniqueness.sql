-- Allow versioned preview jobs for a changed source snapshot while retaining
-- the existing one-job-per-ingestion/type invariant for every other job type.
-- Active preview convergence remains enforced separately per email.

drop index if exists public.ei_processing_jobs_ingestion_type_idx;

create unique index ei_processing_jobs_ingestion_type_idx
  on public.ei_processing_jobs (ingestion_id, job_type)
  where job_type <> 'generate_email_preview';
