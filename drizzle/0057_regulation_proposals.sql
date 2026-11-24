-- Context layer: regulations proposed by AI from the statements companies make about what they
-- support or comply with (the patterns in regulation-candidates.ts miss unusual names). A row is
-- only a suggestion shown beside the pattern-found candidates; it counts once a person tracks it
-- (ci_regulations). Additive and forward-only.
CREATE TABLE IF NOT EXISTS `ci_regulation_proposals` (
  `slug` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `company_id` text NOT NULL,
  `statement_type` text NOT NULL CHECK (`statement_type` IN ('signal','event','knowledge_item')),
  `statement_id` text NOT NULL,
  `excerpt` text NOT NULL,
  `confidence` integer NOT NULL CHECK (`confidence` BETWEEN 0 AND 100),
  `rationale` text NOT NULL DEFAULT '',
  `created_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
