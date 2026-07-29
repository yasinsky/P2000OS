CREATE TABLE IF NOT EXISTS `ci_company_profile_scan_runs` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `trigger` text NOT NULL CHECK (`trigger` IN ('initial','manual','bulk')),
  `status` text NOT NULL CHECK (`status` IN ('collecting','analyzing','pending_review','completed','unresolved','failed')),
  `company_updated_at` text NOT NULL,
  `task_id` text,
  `feedback_token` text,
  `provider_id` text,
  `model_id` text,
  `policy_version` text,
  `instruction_version` text NOT NULL,
  `schema_version` text NOT NULL,
  `scan_version` text NOT NULL,
  `safe_error_code` text,
  `unresolved_reason` text,
  `review_outcome` text,
  `started_at` text NOT NULL,
  `completed_at` text,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_profile_scans_company_started_idx`
  ON `ci_company_profile_scan_runs` (`company_id`,`started_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_profile_scans_status_idx`
  ON `ci_company_profile_scan_runs` (`status`,`started_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_company_profile_scans_active_idx`
  ON `ci_company_profile_scan_runs` (`company_id`)
  WHERE `status` IN ('collecting','analyzing');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_company_profile_scans_initial_idx`
  ON `ci_company_profile_scan_runs` (`company_id`)
  WHERE `trigger` = 'initial';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_company_profile_scan_evidence` (
  `scan_id` text NOT NULL,
  `evidence_id` text,
  `canonical_url` text NOT NULL,
  `collection_status` text NOT NULL,
  `error_code` text,
  PRIMARY KEY (`scan_id`,`canonical_url`),
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_profile_scan_evidence_evidence_idx`
  ON `ci_company_profile_scan_evidence` (`evidence_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_company_field_suggestions` (
  `id` text PRIMARY KEY NOT NULL,
  `scan_id` text NOT NULL,
  `company_id` text NOT NULL,
  `field_name` text NOT NULL CHECK (`field_name` IN ('name','websiteUrl','legalEntities','productUrls','socialUrls','notes')),
  `operation` text NOT NULL CHECK (`operation` IN ('fill','add','replace')),
  `suggested_value_json` text NOT NULL,
  `confidence` integer NOT NULL CHECK (`confidence` BETWEEN 0 AND 100),
  `rationale` text NOT NULL,
  `evidence_references_json` text NOT NULL,
  `status` text DEFAULT 'pending' NOT NULL CHECK (`status` IN ('pending','accepted','edited','rejected','applied')),
  `reviewed_at` text,
  `applied_at` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_field_suggestions_scan_idx`
  ON `ci_company_field_suggestions` (`scan_id`,`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_field_suggestions_pending_idx`
  ON `ci_company_field_suggestions` (`company_id`,`status`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_company_profile_revisions` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `source` text NOT NULL CHECK (`source` IN ('manual','scan')),
  `scan_id` text,
  `before_profile_json` text NOT NULL,
  `after_profile_json` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_profile_revisions_company_idx`
  ON `ci_company_profile_revisions` (`company_id`,`created_at`);
