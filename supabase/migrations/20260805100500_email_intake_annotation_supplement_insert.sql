-- Allow an authenticated owner to add a note supplement (extending "Your
-- note" without editing the original forwarding note) while forbidding any
-- authenticated insert claiming to be the original forwarding_note or
-- postmark_envelope note, which must remain processor-authored only.
create policy "annotations_insert_own_supplement" on ei_annotations
  for insert with check (auth.uid() = user_id and source = 'user_supplement');
