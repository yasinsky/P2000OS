-- Sequence 3 of D2 (Richer Email Evidence via Link Capture): capture a
-- `content`-classified link's actual page/PDF and store normalized text
-- alongside it. Columns are nullable and filled in by a later UPDATE (via
-- the existing email_link_evidence_update_own policy from Sequence 2) once
-- a user triggers capture -- capture stays a separate, opt-in step from
-- resolution, per the sequence's design decisions.

alter table public.ei_email_link_evidence
  add column content_type text,
  add column stored_content_path text,
  add column normalized_text text,
  add column fetched_at timestamptz;

insert into storage.buckets (id, name, public)
values ('email-link-content', 'email-link-content', false)
on conflict (id) do nothing;

create policy "email_link_content_select_own" on storage.objects
  for select using (
    bucket_id = 'email-link-content'
    and auth.uid()::text = (storage.foldername(name))[1]
  );
