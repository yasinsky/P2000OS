-- Whether a competitor's feature matters to you, and which regulations you track or ignore.
ALTER TABLE `ci_company_knowledge_items` ADD COLUMN `relevance` text;
--> statement-breakpoint
ALTER TABLE `ci_company_knowledge_items` ADD COLUMN `relevance_source` text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_regulations` (
  `slug` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `state` text NOT NULL CHECK (`state` IN ('tracked','ignored')),
  `decided_at` text NOT NULL
);
