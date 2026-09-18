-- Follow-up to D2 Sequence 2: classifyResolvedLink's "everything else is
-- content" fallback was catching map/directions destinations (e.g. a
-- sender's-address Google Maps link from an email footer) -- a real,
-- reachable destination, but not marketing content worth capturing as
-- evidence. Adds "utility" as its own resolved category instead.

alter table public.ei_email_link_evidence
  drop constraint ei_email_link_evidence_category_check;
alter table public.ei_email_link_evidence
  add constraint ei_email_link_evidence_category_check
  check (category in ('tracking', 'unsubscribe', 'unclassified', 'content', 'social', 'utility'));
