-- Private Storage buckets for source preservation and generated artifacts.
-- Paths are scoped as {user_id}/{email_id}/... so RLS can enforce tenant
-- isolation by matching the first path segment to auth.uid().

insert into storage.buckets (id, name, public)
values
  ('raw-emails', 'raw-emails', false),
  ('attachments', 'attachments', false),
  ('email-previews', 'email-previews', false),
  ('processing-artifacts', 'processing-artifacts', false)
on conflict (id) do nothing;

create policy "raw_emails_select_own" on storage.objects
  for select using (
    bucket_id = 'raw-emails'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "attachments_select_own" on storage.objects
  for select using (
    bucket_id = 'attachments'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "email_previews_select_own" on storage.objects
  for select using (
    bucket_id = 'email-previews'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- processing-artifacts (raw Postmark payloads) intentionally has no client-side
-- select policy: it's restricted to service-role access per the build spec.
