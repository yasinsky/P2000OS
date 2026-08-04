-- Phase 2 reliability additions for the Postmark inbound Edge Function:
-- a checksum for the preserved webhook payload artifact (the raw .eml already
-- has one in source_checksum), and a uniqueness guarantee so a processing job
-- is never enqueued twice for the same ingestion, including across retries.

alter table ei_ingestions
  add column postmark_payload_checksum text;

create unique index ei_processing_jobs_ingestion_type_idx
  on ei_processing_jobs (ingestion_id, job_type);
