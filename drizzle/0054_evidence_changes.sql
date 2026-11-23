-- What changed between a page version and the one before it (proposal: temporal and contextual
-- intelligence, layer 1). Shadow mode: DERIVED from the two versions' normalized text by
-- lib/competitive-intelligence/page-change.ts, so it can be rebuilt or dropped. ci_evidence is
-- never touched and nothing reads this table yet. Additive and forward-only.

CREATE TABLE IF NOT EXISTS `ci_evidence_changes` (
  `evidence_id` text PRIMARY KEY NOT NULL,
  `previous_evidence_id` text NOT NULL,
  `company_id` text NOT NULL,
  `materiality` text NOT NULL CHECK (`materiality` IN ('none','cosmetic','structural','substantive')),
  `unchanged_count` integer NOT NULL DEFAULT 0,
  `cosmetic_count` integer NOT NULL DEFAULT 0,
  `substantive_count` integer NOT NULL DEFAULT 0,
  `added_count` integer NOT NULL DEFAULT 0,
  `removed_count` integer NOT NULL DEFAULT 0,
  `truncated` integer NOT NULL DEFAULT 0 CHECK (`truncated` IN (0,1)),
  `classifier_version` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`previous_evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_evidence_changes_company_idx` ON `ci_evidence_changes` (`company_id`,`materiality`);
