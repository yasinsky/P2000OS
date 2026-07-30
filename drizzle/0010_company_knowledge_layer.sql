ALTER TABLE `ci_company_profile_scan_runs` ADD COLUMN `research_topics_json` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_company_knowledge_candidates` (
  `id` text PRIMARY KEY NOT NULL,
  `scan_id` text NOT NULL,
  `company_id` text NOT NULL,
  `topic` text NOT NULL,
  `statement` text NOT NULL,
  `confidence` integer NOT NULL CHECK (`confidence` BETWEEN 0 AND 100),
  `rationale` text NOT NULL,
  `evidence_references_json` text NOT NULL,
  `status` text DEFAULT 'pending' NOT NULL CHECK (`status` IN ('pending','edited','rejected','applied')),
  `reviewed_at` text,
  `applied_at` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_knowledge_candidates_scan_idx`
  ON `ci_company_knowledge_candidates` (`scan_id`,`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_knowledge_candidates_company_idx`
  ON `ci_company_knowledge_candidates` (`company_id`,`status`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_company_knowledge_items` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `topic` text NOT NULL,
  `statement` text NOT NULL,
  `confidence` integer NOT NULL CHECK (`confidence` BETWEEN 0 AND 100),
  `origin_scan_id` text NOT NULL,
  `origin_candidate_id` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`origin_scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`),
  FOREIGN KEY (`origin_candidate_id`) REFERENCES `ci_company_knowledge_candidates`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_company_knowledge_items_candidate_idx`
  ON `ci_company_knowledge_items` (`origin_candidate_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_knowledge_items_company_idx`
  ON `ci_company_knowledge_items` (`company_id`,`topic`,`created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_company_knowledge_item_sources` (
  `id` text PRIMARY KEY NOT NULL,
  `knowledge_item_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  `source_url` text NOT NULL,
  `excerpt` text NOT NULL,
  `claim` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`knowledge_item_id`) REFERENCES `ci_company_knowledge_items`(`id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_knowledge_sources_item_idx`
  ON `ci_company_knowledge_item_sources` (`knowledge_item_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_knowledge_sources_evidence_idx`
  ON `ci_company_knowledge_item_sources` (`evidence_id`);
