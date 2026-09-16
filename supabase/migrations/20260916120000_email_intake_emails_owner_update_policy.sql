-- ei_emails has row level security enabled (20260804082453_ei_core_schema.sql)
-- with only an owner SELECT policy. Later migrations added directly-updated
-- owner columns to this same table -- matched_company_* (company-match
-- confirm/dismiss, 20260807090000_email_intake_evidence_lifecycle_and_signals.sql)
-- and archived_at (archive/unarchive, same migration) -- without a
-- corresponding UPDATE policy. Every UPDATE from the authenticated user's own
-- session therefore matches zero rows under RLS: no SQL error, so the app
-- code (which mostly did not check the affected-row count) treated it as a
-- silent no-op instead of a failure.

create policy "emails_update_own" on ei_emails
  for update using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
