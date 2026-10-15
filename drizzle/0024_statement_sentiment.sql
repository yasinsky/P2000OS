CREATE TABLE IF NOT EXISTS `ci_statement_sentiment` (
  `statement_key` text PRIMARY KEY NOT NULL,
  `evidence_id` text NOT NULL,
  `label` text NOT NULL CHECK (`label` IN ('positive','neutral','negative','mixed')),
  `source` text NOT NULL CHECK (`source` IN ('ai','user')),
  `confidence` real,
  `ai_task_id` text,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_statement_sentiment_evidence_idx` ON `ci_statement_sentiment` (`evidence_id`);
