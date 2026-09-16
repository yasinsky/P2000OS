ALTER TABLE `ci_insights` ADD COLUMN `effective_date` text;
--> statement-breakpoint
ALTER TABLE `ci_insights` ADD COLUMN `jurisdiction` text;
--> statement-breakpoint
ALTER TABLE `ci_insights` ADD COLUMN `applicability` text;
--> statement-breakpoint
ALTER TABLE `ci_insights` ADD COLUMN `compliance_type` text;
--> statement-breakpoint
ALTER TABLE `ci_insights` ADD COLUMN `detected_language` text;
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `is_official_source` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `ci_evidence` ADD COLUMN `is_official_source` integer DEFAULT 0 NOT NULL;
