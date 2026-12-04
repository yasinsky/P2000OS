-- UX-05: "since last viewed" for Context › Changes. One row per person and organisation: changes recorded
-- up to seen_through have been marked as seen by that person. Viewing a page never writes here; only
-- the explicit "Mark as seen" action does. user_key is the signed-in email (lower case), so two
-- admins who share the original database keep separate states.
CREATE TABLE IF NOT EXISTS ci_change_seen (
  user_key TEXT NOT NULL,
  company_id TEXT NOT NULL,
  seen_through TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_key, company_id)
);
