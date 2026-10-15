-- Archive state for insights, briefs and statements (evidence uses ci_evidence_archive, migration 0023).
ALTER TABLE `ci_insights` ADD COLUMN `archived_at` text;
--> statement-breakpoint
ALTER TABLE `ci_briefs` ADD COLUMN `archived_at` text;
--> statement-breakpoint
-- Statements are derived from evidence, so a dismissal is stored by id; "deleted" is a tombstone.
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
-- Permanently deleting a company removes its whole graph, including evidence rows that point at each
-- other. Archived evidence may therefore have its version/duplicate pointers cleared, and nothing else.
DROP TRIGGER IF EXISTS `ci_evidence_immutable_update`;
--> statement-breakpoint
CREATE TRIGGER `ci_evidence_immutable_update`
BEFORE UPDATE ON `ci_evidence`
WHEN NOT (
  EXISTS (SELECT 1 FROM `ci_evidence_archive` WHERE `evidence_id` = OLD.`id`)
  AND NEW.`id` = OLD.`id` AND NEW.`company_id` = OLD.`company_id` AND NEW.`title` = OLD.`title`
  AND NEW.`original_content` = OLD.`original_content` AND NEW.`normalized_content` = OLD.`normalized_content`
  AND NEW.`original_hash` = OLD.`original_hash` AND NEW.`normalized_hash` = OLD.`normalized_hash`
  AND NEW.`retrieved_at` = OLD.`retrieved_at` AND NEW.`metadata_json` = OLD.`metadata_json`
  AND NEW.`previous_evidence_id` IS NULL AND NEW.`duplicate_of_id` IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'ci_evidence rows are immutable');
END;
