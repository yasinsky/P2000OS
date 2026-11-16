-- Page cards (page-understanding plan, phase 3). Additive and forward-only. A card is a compact,
-- validated description of one captured page, written from its structured blocks; derived data
-- that can be rebuilt. ci_evidence is untouched. A page whose readable content did not change
-- (same content_fingerprint on the same URL) reuses the earlier card without a model call.
CREATE TABLE IF NOT EXISTS `ci_page_cards` (
  `evidence_id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `canonical_url` text,
  `page_type` text,
  `template_key` text,
  `content_fingerprint` text NOT NULL,
  `schema_version` text NOT NULL,
  `status` text NOT NULL CHECK (`status` IN ('ok','reused','rejected')),
  `reused_from` text,
  `card_json` text,
  `dropped_json` text NOT NULL DEFAULT '[]',
  `rejection_reason` text,
  `model_id` text,
  `cost_usd` real,
  `created_at` text NOT NULL,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_page_cards_reuse_idx` ON `ci_page_cards` (`company_id`,`canonical_url`,`content_fingerprint`,`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_page_cards_status_idx` ON `ci_page_cards` (`company_id`,`status`);
