-- Extraction ledger (page-understanding plan, phase 4). Additive and forward-only.
-- Remembers which lines of evidence a model has already read for a given task, so a re-run
-- sends only lines it has not seen. A unit id is the content hash of one line (the same hash
-- page blocks use), so identical text on another page of the same company is also skipped.
-- Entries are scoped to the extraction version: changing the instructions re-reads everything.
-- Derived and disposable: dropping a row only means that line is read again.

CREATE TABLE IF NOT EXISTS `ci_extraction_ledger` (
  `company_id` text NOT NULL,
  `task` text NOT NULL,
  `version` text NOT NULL,
  `unit_id` text NOT NULL,
  `first_evidence_id` text NOT NULL,
  `processed_at` text NOT NULL,
  PRIMARY KEY (`company_id`, `task`, `version`, `unit_id`),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
