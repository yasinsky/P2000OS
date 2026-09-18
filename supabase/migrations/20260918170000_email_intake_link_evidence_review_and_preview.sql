-- Human-in-the-loop link review (dismiss/restore) and "view in browser"
-- detection, layered onto D2's link evidence pipeline:
--
-- * dismissed_at: an independent axis from `category` -- whether a human
--   wants this link kept in view, not what kind of link it resolved to.
--   Nullable/reversible (restore just clears it), mirroring the
--   deleted_at/archived_at soft-state columns already used on ei_emails.
-- * is_browser_preview: set at Sequence 1 extraction time from the link's
--   anchor label ("View in browser" etc). Kept separate from `category`
--   because that same link is very often shaped exactly like the ESP
--   click-tracking redirects around it and needs to flow through
--   resolution/capture like any other unclassified link -- this flag
--   survives that reclassification so the UI can still call it out.

alter table public.ei_email_link_evidence
  add column dismissed_at timestamptz,
  add column is_browser_preview boolean not null default false;
