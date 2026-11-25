-- Context layer: the day a captured page says it was first published, read from its own
-- metadata. Evidence rows are immutable, so the derived date lives beside them. A row with no
-- date means the page was checked and states none; no row means it has not been checked.
-- Additive and forward-only.
CREATE TABLE IF NOT EXISTS `ci_evidence_dates` (
  `evidence_id` text PRIMARY KEY NOT NULL,
  `published_on` text,
  `source` text CHECK (`source` IN ('meta','json_ld')),
  `checked_at` text NOT NULL,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
