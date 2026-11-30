-- Signal coverage: which part of a stored page the signal extractor has read.
-- A long page is read in windows (at most 40,000 characters or 120 lines each); one row per
-- window records the hash of the text that was read, so a window is read again only when its
-- text changed. Additive and forward-only; evidence itself is never modified.

CREATE TABLE IF NOT EXISTS `ci_signal_coverage` (
  `evidence_id` text NOT NULL,
  `window_index` integer NOT NULL CHECK (`window_index` >= 0),
  `content_hash` text NOT NULL,
  `operation_id` text,
  `covered_at` text NOT NULL,
  PRIMARY KEY (`evidence_id`, `window_index`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
