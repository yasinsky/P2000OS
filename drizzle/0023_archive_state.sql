ALTER TABLE `ci_evidence_workflow_state` ADD COLUMN `archived_at` text;
--> statement-breakpoint
ALTER TABLE `ci_evidence_workflow_state` ADD COLUMN `review_status_before_archive` text;
--> statement-breakpoint
ALTER TABLE `ci_insights` ADD COLUMN `archived_at` text;
--> statement-breakpoint
ALTER TABLE `ci_briefs` ADD COLUMN `archived_at` text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_statement_dismissals` (
  `statement_id` text PRIMARY KEY NOT NULL,
  `evidence_id` text NOT NULL,
  `text` text NOT NULL,
  `archived_at` text NOT NULL,
  `deleted_at` text,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_statement_dismissals_evidence_idx` ON `ci_statement_dismissals` (`evidence_id`);
--> statement-breakpoint
-- Evidence stays immutable except for permanent deletion from the archive. The app
-- marks the rows it is purging inside one atomic batch; the triggers honour only that marker.
CREATE TABLE IF NOT EXISTS `ci_evidence_purge` (
  `evidence_id` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
DROP TRIGGER IF EXISTS `ci_evidence_immutable_update`;
--> statement-breakpoint
CREATE TRIGGER `ci_evidence_immutable_update`
BEFORE UPDATE ON `ci_evidence`
WHEN NOT (
  OLD.previous_evidence_id IN (SELECT evidence_id FROM ci_evidence_purge)
  OR OLD.duplicate_of_id IN (SELECT evidence_id FROM ci_evidence_purge)
)
BEGIN
  SELECT RAISE(ABORT, 'ci_evidence rows are immutable');
END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `ci_evidence_immutable_delete`;
--> statement-breakpoint
CREATE TRIGGER `ci_evidence_immutable_delete`
BEFORE DELETE ON `ci_evidence`
WHEN OLD.id NOT IN (SELECT evidence_id FROM ci_evidence_purge)
BEGIN
  SELECT RAISE(ABORT, 'ci_evidence rows are immutable');
END;
