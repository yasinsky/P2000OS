ALTER TABLE `ai_task_attempts` ADD COLUMN `provider_error_code` text;
--> statement-breakpoint
ALTER TABLE `ai_task_attempts` ADD COLUMN `safe_error_message` text;
--> statement-breakpoint
ALTER TABLE `ai_task_attempts` ADD COLUMN `provider_request_id` text;
--> statement-breakpoint
ALTER TABLE `ai_task_attempts` ADD COLUMN `response_category` text;
--> statement-breakpoint
ALTER TABLE `ai_task_attempts` ADD COLUMN `validation_category` text;
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `enabled_before_archive` integer;
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `status_before_archive` text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_operations` (
  `id` text PRIMARY KEY NOT NULL,
  `operation_type` text NOT NULL,
  `parent_operation_id` text,
  `correlation_key` text,
  `retry_of_id` text,
  `company_id` text,
  `source_id` text,
  `evidence_id` text,
  `scan_id` text,
  `analysis_id` text,
  `proposal_id` text,
  `brief_id` text,
  `state` text NOT NULL CHECK (`state` IN (
    'queued','running','awaiting_review','partially_succeeded','succeeded',
    'blocked','unresolved','failed','stale'
  )),
  `stage` text NOT NULL,
  `completed_units` integer DEFAULT 0 NOT NULL,
  `total_units` integer,
  `message` text NOT NULL,
  `safe_error_code` text,
  `retryable` integer DEFAULT 0 NOT NULL,
  `attempt_count` integer DEFAULT 0 NOT NULL,
  `initiator` text NOT NULL,
  `created_at` text NOT NULL,
  `started_at` text,
  `heartbeat_at` text,
  `completed_at` text,
  `result_route` text,
  `resolved_by_operation_id` text,
  FOREIGN KEY (`parent_operation_id`) REFERENCES `ci_operations`(`id`),
  FOREIGN KEY (`retry_of_id`) REFERENCES `ci_operations`(`id`),
  FOREIGN KEY (`resolved_by_operation_id`) REFERENCES `ci_operations`(`id`),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`source_id`) REFERENCES `ci_sources`(`id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`),
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`),
  FOREIGN KEY (`analysis_id`) REFERENCES `ci_analyses`(`id`),
  FOREIGN KEY (`brief_id`) REFERENCES `ci_briefs`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_operations_correlation_idx`
  ON `ci_operations` (`correlation_key`) WHERE `correlation_key` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_operations_active_idx`
  ON `ci_operations` (`state`,`heartbeat_at`,`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_operations_company_idx`
  ON `ci_operations` (`company_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_operational_issues` (
  `id` text PRIMARY KEY NOT NULL,
  `fingerprint` text NOT NULL,
  `issue_type` text NOT NULL,
  `company_id` text,
  `source_id` text,
  `evidence_id` text,
  `scan_id` text,
  `analysis_id` text,
  `proposal_id` text,
  `stage` text NOT NULL,
  `safe_error_code` text NOT NULL,
  `status` text DEFAULT 'open' NOT NULL CHECK (`status` IN ('open','resolved','acknowledged')),
  `occurrence_count` integer DEFAULT 1 NOT NULL,
  `preserved_work` text NOT NULL,
  `failed_work` text NOT NULL,
  `retryability` text NOT NULL,
  `primary_action` text NOT NULL,
  `primary_action_route` text NOT NULL,
  `alternative_actions_json` text DEFAULT '[]' NOT NULL,
  `first_seen_at` text NOT NULL,
  `last_seen_at` text NOT NULL,
  `last_operation_id` text,
  `resolved_at` text,
  `resolved_by_operation_id` text,
  `resolution_summary` text,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`source_id`) REFERENCES `ci_sources`(`id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`),
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`),
  FOREIGN KEY (`analysis_id`) REFERENCES `ci_analyses`(`id`),
  FOREIGN KEY (`last_operation_id`) REFERENCES `ci_operations`(`id`),
  FOREIGN KEY (`resolved_by_operation_id`) REFERENCES `ci_operations`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_operational_issues_fingerprint_idx`
  ON `ci_operational_issues` (`fingerprint`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_operational_issues_open_idx`
  ON `ci_operational_issues` (`status`,`issue_type`,`last_seen_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_issue_events` (
  `id` text PRIMARY KEY NOT NULL,
  `issue_id` text NOT NULL,
  `operation_id` text,
  `stage` text NOT NULL,
  `safe_error_code` text NOT NULL,
  `canonical_url` text,
  `safe_details_json` text DEFAULT '{}' NOT NULL,
  `pipeline_version` text,
  `policy_version` text,
  `occurred_at` text NOT NULL,
  FOREIGN KEY (`issue_id`) REFERENCES `ci_operational_issues`(`id`),
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_issue_events_issue_idx`
  ON `ci_issue_events` (`issue_id`,`occurred_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_resolution_signals` (
  `id` text PRIMARY KEY NOT NULL,
  `issue_id` text,
  `operation_id` text,
  `replacement_operation_id` text,
  `chosen_action` text NOT NULL,
  `outcome` text NOT NULL,
  `user_reason` text,
  `source_class` text,
  `host` text,
  `redirect_pattern` text,
  `safe_error_category` text,
  `provider_id` text,
  `model_id` text,
  `pipeline_version` text,
  `policy_version` text,
  `consent_scope` text DEFAULT 'structured_outcome_only' NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`issue_id`) REFERENCES `ci_operational_issues`(`id`),
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`),
  FOREIGN KEY (`replacement_operation_id`) REFERENCES `ci_operations`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_resolution_signals_policy_idx`
  ON `ci_resolution_signals` (`safe_error_category`,`pipeline_version`,`policy_version`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_scan_manifest` (
  `id` text PRIMARY KEY NOT NULL,
  `scan_id` text NOT NULL,
  `requested_url` text NOT NULL,
  `final_url` text,
  `aliases_json` text DEFAULT '[]' NOT NULL,
  `source_class` text NOT NULL,
  `access_mode` text NOT NULL,
  `decision` text NOT NULL,
  `score_json` text DEFAULT '{}' NOT NULL,
  `collection_status` text NOT NULL,
  `safe_error_code` text,
  `evidence_id` text,
  `created_at` text NOT NULL,
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_scan_manifest_requested_idx`
  ON `ci_scan_manifest` (`scan_id`,`requested_url`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_scan_manifest_final_idx`
  ON `ci_scan_manifest` (`scan_id`,`final_url`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_evidence_aliases` (
  `evidence_id` text NOT NULL,
  `requested_url` text NOT NULL,
  `final_url` text NOT NULL,
  `scan_id` text,
  `created_at` text NOT NULL,
  PRIMARY KEY (`evidence_id`,`requested_url`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`),
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_archive_retrievals` (
  `id` text PRIMARY KEY NOT NULL,
  `operation_id` text NOT NULL,
  `issue_id` text,
  `company_id` text NOT NULL,
  `original_target_url` text NOT NULL,
  `snapshot_url` text NOT NULL,
  `archive_host` text NOT NULL,
  `snapshot_at` text,
  `retrieved_at` text NOT NULL,
  `acquisition_method` text DEFAULT 'user_selected_public_snapshot' NOT NULL,
  `initiated_by` text NOT NULL,
  `evidence_id` text,
  `resolved_issue` integer DEFAULT 0 NOT NULL,
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`),
  FOREIGN KEY (`issue_id`) REFERENCES `ci_operational_issues`(`id`),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_archive_retrievals_operation_idx`
  ON `ci_archive_retrievals` (`operation_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_evidence_workflow_state` (
  `evidence_id` text PRIMARY KEY NOT NULL,
  `reviewed_at` text,
  `reviewed_by` text,
  `profile_linked_at` text,
  `latest_proposal_id` text,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_profile_proposal_runs` (
  `id` text PRIMARY KEY NOT NULL,
  `operation_id` text NOT NULL,
  `company_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  `annotation_id` text,
  `user_context` text,
  `company_updated_at` text NOT NULL,
  `version` integer NOT NULL,
  `status` text NOT NULL CHECK (`status` IN ('running','pending_review','completed','unresolved','failed')),
  `task_id` text,
  `feedback_token` text,
  `provider_id` text,
  `model_id` text,
  `policy_version` text,
  `instruction_version` text NOT NULL,
  `schema_version` text NOT NULL,
  `safe_error_code` text,
  `unresolved_reason` text,
  `review_outcome` text,
  `created_at` text NOT NULL,
  `completed_at` text,
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`),
  FOREIGN KEY (`annotation_id`) REFERENCES `ci_annotations`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_profile_proposal_version_idx`
  ON `ci_profile_proposal_runs` (`evidence_id`,`version`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_profile_proposal_company_idx`
  ON `ci_profile_proposal_runs` (`company_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE TABLE `ci_company_field_suggestions_v2` (
  `id` text PRIMARY KEY NOT NULL,
  `scan_id` text,
  `proposal_run_id` text,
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
  CHECK ((`scan_id` IS NOT NULL AND `proposal_run_id` IS NULL) OR (`scan_id` IS NULL AND `proposal_run_id` IS NOT NULL)),
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`),
  FOREIGN KEY (`proposal_run_id`) REFERENCES `ci_profile_proposal_runs`(`id`),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`)
);
--> statement-breakpoint
INSERT INTO `ci_company_field_suggestions_v2` (
  `id`,`scan_id`,`proposal_run_id`,`company_id`,`field_name`,`operation`,
  `suggested_value_json`,`confidence`,`rationale`,`evidence_references_json`,
  `status`,`reviewed_at`,`applied_at`,`created_at`
)
SELECT `id`,`scan_id`,NULL,`company_id`,`field_name`,`operation`,
  `suggested_value_json`,`confidence`,`rationale`,`evidence_references_json`,
  `status`,`reviewed_at`,`applied_at`,`created_at`
FROM `ci_company_field_suggestions`;
--> statement-breakpoint
DROP TABLE `ci_company_field_suggestions`;
--> statement-breakpoint
ALTER TABLE `ci_company_field_suggestions_v2` RENAME TO `ci_company_field_suggestions`;
--> statement-breakpoint
CREATE INDEX `ci_company_field_suggestions_scan_idx`
  ON `ci_company_field_suggestions` (`scan_id`,`status`);
--> statement-breakpoint
CREATE INDEX `ci_company_field_suggestions_proposal_idx`
  ON `ci_company_field_suggestions` (`proposal_run_id`,`status`);
--> statement-breakpoint
CREATE INDEX `ci_company_field_suggestions_pending_idx`
  ON `ci_company_field_suggestions` (`company_id`,`status`);
--> statement-breakpoint
CREATE TABLE `ci_company_profile_revisions_v2` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `source` text NOT NULL CHECK (`source` IN ('manual','scan','evidence_proposal')),
  `scan_id` text,
  `proposal_run_id` text,
  `before_profile_json` text NOT NULL,
  `after_profile_json` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`scan_id`) REFERENCES `ci_company_profile_scan_runs`(`id`),
  FOREIGN KEY (`proposal_run_id`) REFERENCES `ci_profile_proposal_runs`(`id`)
);
--> statement-breakpoint
INSERT INTO `ci_company_profile_revisions_v2` (
  `id`,`company_id`,`source`,`scan_id`,`proposal_run_id`,
  `before_profile_json`,`after_profile_json`,`created_at`
)
SELECT `id`,`company_id`,`source`,`scan_id`,NULL,
  `before_profile_json`,`after_profile_json`,`created_at`
FROM `ci_company_profile_revisions`;
--> statement-breakpoint
DROP TABLE `ci_company_profile_revisions`;
--> statement-breakpoint
ALTER TABLE `ci_company_profile_revisions_v2` RENAME TO `ci_company_profile_revisions`;
--> statement-breakpoint
CREATE INDEX `ci_company_profile_revisions_company_idx`
  ON `ci_company_profile_revisions` (`company_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_profile_field_provenance` (
  `id` text PRIMARY KEY NOT NULL,
  `revision_id` text NOT NULL,
  `company_id` text NOT NULL,
  `field_name` text NOT NULL,
  `evidence_id` text NOT NULL,
  `proposal_run_id` text NOT NULL,
  `suggestion_id` text NOT NULL,
  `applied_value_json` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`revision_id`) REFERENCES `ci_company_profile_revisions`(`id`),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`),
  FOREIGN KEY (`proposal_run_id`) REFERENCES `ci_profile_proposal_runs`(`id`),
  FOREIGN KEY (`suggestion_id`) REFERENCES `ci_company_field_suggestions`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_profile_field_provenance_evidence_idx`
  ON `ci_profile_field_provenance` (`evidence_id`,`field_name`);
