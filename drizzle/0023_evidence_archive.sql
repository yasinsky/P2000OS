-- Evidence rows stay immutable. Dismissing a file records it here instead; archived
-- evidence is excluded from every analysis, list and export. Permanent deletion is the
-- only mutation allowed on evidence, and only for rows that are in this table.
CREATE TABLE IF NOT EXISTS `ci_evidence_archive` (
  `evidence_id` text PRIMARY KEY NOT NULL,
  `archived_at` text NOT NULL
);
--> statement-breakpoint
DROP TRIGGER IF EXISTS `ci_evidence_immutable_delete`;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `ci_evidence_immutable_delete`
BEFORE DELETE ON `ci_evidence`
WHEN NOT EXISTS (SELECT 1 FROM `ci_evidence_archive` WHERE `evidence_id` = OLD.`id`)
BEGIN
  SELECT RAISE(ABORT, 'ci_evidence rows are immutable');
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_dismissed_imports` (
  `email_id` text PRIMARY KEY NOT NULL,
  `dismissed_at` text NOT NULL
);
