-- Sequence 2 of D2 (Richer Email Evidence via Link Capture): resolve each
-- unclassified link's redirect chain to a final destination and classify
-- against it. Widens the category check to the resolved-classification set
-- and adds resolved_url alongside it. Unlike Sequence 1's append-only insert,
-- rows here are genuinely updated post-insert (resolved_url/category filled
-- in after resolution), so this table now needs an UPDATE policy -- added
-- deliberately, applying the lesson from
-- 20260916120000_email_intake_emails_owner_update_policy.sql rather than
-- repeating the mistake it documents.

alter table public.ei_email_link_evidence
  drop constraint ei_email_link_evidence_category_check;
alter table public.ei_email_link_evidence
  add constraint ei_email_link_evidence_category_check
  check (category in ('tracking', 'unsubscribe', 'unclassified', 'content', 'social'));

create policy "email_link_evidence_update_own" on public.ei_email_link_evidence
  for update using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
