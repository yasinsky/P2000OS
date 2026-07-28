CREATE TABLE IF NOT EXISTS `ci_companies` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `slug` text NOT NULL,
  `legal_entities_json` text DEFAULT '[]' NOT NULL,
  `website_url` text,
  `product_urls_json` text DEFAULT '[]' NOT NULL,
  `social_urls_json` text DEFAULT '[]' NOT NULL,
  `notes` text,
  `status` text DEFAULT 'active' NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_companies_slug_idx` ON `ci_companies` (`slug`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_companies_status_idx` ON `ci_companies` (`status`,`name`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_sources` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `source_type` text DEFAULT 'website' NOT NULL,
  `label` text NOT NULL,
  `url` text NOT NULL,
  `canonical_url` text NOT NULL,
  `enabled` integer DEFAULT 1 NOT NULL,
  `cadence_hours` integer DEFAULT 168 NOT NULL,
  `etag` text,
  `last_modified` text,
  `last_checked_at` text,
  `next_due_at` text,
  `latest_status` text DEFAULT 'not_checked' NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_sources_company_url_idx` ON `ci_sources` (`company_id`,`canonical_url`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_sources_due_idx` ON `ci_sources` (`enabled`,`next_due_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_evidence` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `source_id` text,
  `version_number` integer DEFAULT 1 NOT NULL,
  `previous_evidence_id` text,
  `duplicate_of_id` text,
  `original_url` text,
  `canonical_url` text,
  `title` text NOT NULL,
  `author` text,
  `language` text,
  `media_type` text DEFAULT 'text/plain' NOT NULL,
  `published_at` text,
  `retrieved_at` text NOT NULL,
  `original_content` text NOT NULL,
  `normalized_content` text NOT NULL,
  `original_hash` text NOT NULL,
  `normalized_hash` text NOT NULL,
  `metadata_json` text DEFAULT '{}' NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`source_id`) REFERENCES `ci_sources`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`previous_evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`duplicate_of_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_evidence_source_version_idx` ON `ci_evidence` (`source_id`,`version_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_evidence_company_retrieved_idx` ON `ci_evidence` (`company_id`,`retrieved_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_evidence_hash_idx` ON `ci_evidence` (`normalized_hash`);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `ci_evidence_immutable_update`
BEFORE UPDATE ON `ci_evidence`
BEGIN
  SELECT RAISE(ABORT, 'ci_evidence rows are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `ci_evidence_immutable_delete`
BEFORE DELETE ON `ci_evidence`
BEGIN
  SELECT RAISE(ABORT, 'ci_evidence rows are immutable');
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_source_checks` (
  `id` text PRIMARY KEY NOT NULL,
  `source_id` text NOT NULL,
  `status` text NOT NULL,
  `http_status` integer,
  `requested_url` text NOT NULL,
  `final_url` text,
  `content_type` text,
  `etag` text,
  `last_modified` text,
  `original_hash` text,
  `normalized_hash` text,
  `evidence_id` text,
  `error_code` text,
  `error_message` text,
  `checked_at` text NOT NULL,
  `duration_ms` integer NOT NULL,
  FOREIGN KEY (`source_id`) REFERENCES `ci_sources`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_source_checks_source_checked_idx` ON `ci_source_checks` (`source_id`,`checked_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_taxonomy_terms` (
  `id` text PRIMARY KEY NOT NULL,
  `slug` text NOT NULL,
  `label` text NOT NULL,
  `active` integer DEFAULT 1 NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_taxonomy_terms_slug_idx` ON `ci_taxonomy_terms` (`slug`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_evidence_classifications` (
  `id` text PRIMARY KEY NOT NULL,
  `evidence_id` text NOT NULL,
  `term_id` text NOT NULL,
  `classification_source` text NOT NULL,
  `confidence` real NOT NULL,
  `corrected` integer DEFAULT 0 NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`term_id`) REFERENCES `ci_taxonomy_terms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_evidence_classification_idx` ON `ci_evidence_classifications` (`evidence_id`,`term_id`,`classification_source`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_processing_runs` (
  `id` text PRIMARY KEY NOT NULL,
  `evidence_id` text NOT NULL,
  `pipeline_version` text NOT NULL,
  `status` text NOT NULL,
  `stages_json` text DEFAULT '{}' NOT NULL,
  `error_code` text,
  `ai_task_id` text,
  `started_at` text NOT NULL,
  `completed_at` text,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_processing_runs_evidence_idx` ON `ci_processing_runs` (`evidence_id`,`started_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_analyses` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  `task_id` text,
  `feedback_token` text,
  `version` integer DEFAULT 1 NOT NULL,
  `status` text NOT NULL,
  `output_json` text DEFAULT '{}' NOT NULL,
  `confidence` real DEFAULT 0 NOT NULL,
  `instruction_version` text NOT NULL,
  `schema_version` text NOT NULL,
  `analysis_version` text NOT NULL,
  `policy_version` text,
  `provider_id` text,
  `model_id` text,
  `unresolved_reason` text,
  `supersedes_id` text,
  `generated_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`supersedes_id`) REFERENCES `ci_analyses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_analyses_evidence_version_idx` ON `ci_analyses` (`evidence_id`,`version`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_insights` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `analysis_id` text NOT NULL,
  `title` text NOT NULL,
  `summary` text NOT NULL,
  `facts_json` text DEFAULT '[]' NOT NULL,
  `observations_json` text DEFAULT '[]' NOT NULL,
  `assumptions_json` text DEFAULT '[]' NOT NULL,
  `implications_json` text DEFAULT '[]' NOT NULL,
  `risks_json` text DEFAULT '[]' NOT NULL,
  `opportunities_json` text DEFAULT '[]' NOT NULL,
  `recommended_actions_json` text DEFAULT '[]' NOT NULL,
  `strategic_importance` integer NOT NULL,
  `relevance` integer NOT NULL,
  `confidence` integer NOT NULL,
  `novelty` integer NOT NULL,
  `recency` integer NOT NULL,
  `evidence_quality` integer NOT NULL,
  `feedback_score` integer DEFAULT 50 NOT NULL,
  `final_score` integer NOT NULL,
  `ranking_policy_version` text NOT NULL,
  `categories_json` text DEFAULT '[]' NOT NULL,
  `rationale` text NOT NULL,
  `status` text DEFAULT 'active' NOT NULL,
  `version` integer DEFAULT 1 NOT NULL,
  `supersedes_id` text,
  `generated_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`analysis_id`) REFERENCES `ci_analyses`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`supersedes_id`) REFERENCES `ci_insights`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_insights_company_score_idx` ON `ci_insights` (`company_id`,`status`,`final_score`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_insight_evidence` (
  `insight_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  `excerpt` text NOT NULL,
  `claim` text NOT NULL,
  PRIMARY KEY (`insight_id`,`evidence_id`,`claim`),
  FOREIGN KEY (`insight_id`) REFERENCES `ci_insights`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_briefs` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `title` text NOT NULL,
  `content_markdown` text NOT NULL,
  `version` integer DEFAULT 1 NOT NULL,
  `status` text DEFAULT 'active' NOT NULL,
  `task_id` text,
  `feedback_token` text,
  `analysis_version` text NOT NULL,
  `instruction_version` text NOT NULL,
  `schema_version` text NOT NULL,
  `supersedes_id` text,
  `generated_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`supersedes_id`) REFERENCES `ci_briefs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_briefs_company_version_idx` ON `ci_briefs` (`company_id`,`version`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_brief_evidence` (
  `brief_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  PRIMARY KEY (`brief_id`,`evidence_id`),
  FOREIGN KEY (`brief_id`) REFERENCES `ci_briefs`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_feedback` (
  `id` text PRIMARY KEY NOT NULL,
  `entity_type` text NOT NULL,
  `entity_id` text NOT NULL,
  `task_id` text,
  `outcome` text NOT NULL,
  `helpful` integer,
  `comment` text,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_feedback_entity_idx` ON `ci_feedback` (`entity_type`,`entity_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_annotations` (
  `id` text PRIMARY KEY NOT NULL,
  `entity_type` text NOT NULL,
  `entity_id` text NOT NULL,
  `body` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_annotations_entity_idx` ON `ci_annotations` (`entity_type`,`entity_id`,`created_at`);
--> statement-breakpoint
INSERT OR IGNORE INTO `ci_taxonomy_terms` (`id`,`slug`,`label`,`active`) VALUES
  ('ci-tax-product','product','Product',1),
  ('ci-tax-pricing','pricing','Pricing',1),
  ('ci-tax-packaging','packaging','Packaging',1),
  ('ci-tax-positioning','positioning','Positioning',1),
  ('ci-tax-messaging','messaging','Messaging',1),
  ('ci-tax-audience','audience','Audience',1),
  ('ci-tax-launch','launch','Launch',1),
  ('ci-tax-partnership','partnership','Partnership',1),
  ('ci-tax-hiring','hiring','Hiring',1),
  ('ci-tax-leadership','leadership','Leadership',1),
  ('ci-tax-acquisition','acquisition','Acquisition',1),
  ('ci-tax-funding','funding','Funding',1),
  ('ci-tax-technology','technology','Technology',1),
  ('ci-tax-security','security','Security',1),
  ('ci-tax-compliance','compliance','Compliance',1),
  ('ci-tax-customer-story','customer-story','Customer Story',1),
  ('ci-tax-thought-leadership','thought-leadership','Thought Leadership',1);
