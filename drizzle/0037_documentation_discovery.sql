-- Documentation discovery: structure snapshots, mappings, hypotheses, verdicts, capture
-- tool setting, host access ledger, policy acknowledgement and declared hosts. Additive only.
CREATE TABLE IF NOT EXISTS `ci_structure_snapshots` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `source_id` text,
  `root_url` text NOT NULL,
  `transport` text NOT NULL CHECK (`transport` IN ('firecrawl','browserless','direct')),
  `structure_source` text NOT NULL CHECK (`structure_source` IN ('sitemap','navigation','links','manual')),
  `node_count` integer DEFAULT 0 NOT NULL,
  `dropped_count` integer DEFAULT 0 NOT NULL,
  `completeness` text NOT NULL CHECK (`completeness` IN ('complete','truncated','insufficient','blocked')),
  `completeness_reason` text DEFAULT '' NOT NULL,
  `parent_snapshot_id` text,
  `operation_id` text,
  `created_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`source_id`) REFERENCES `ci_sources`(`id`),
  FOREIGN KEY (`parent_snapshot_id`) REFERENCES `ci_structure_snapshots`(`id`),
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_structure_snapshots_root_idx`
  ON `ci_structure_snapshots` (`company_id`,`root_url`,`created_at`);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `ci_structure_snapshots_immutable_update`
BEFORE UPDATE ON `ci_structure_snapshots`
BEGIN
  SELECT RAISE(ABORT, 'ci_structure_snapshots rows are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `ci_structure_snapshots_immutable_delete`
BEFORE DELETE ON `ci_structure_snapshots`
BEGIN
  SELECT RAISE(ABORT, 'ci_structure_snapshots rows are immutable');
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_structure_nodes` (
  `id` text PRIMARY KEY NOT NULL,
  `snapshot_id` text NOT NULL,
  `normalized_url` text NOT NULL,
  `title` text NOT NULL,
  `parent_node_id` text,
  `depth` integer NOT NULL CHECK (`depth` BETWEEN 0 AND 2),
  `kind` text NOT NULL CHECK (`kind` IN ('category','section','article','link')),
  `snippet` text DEFAULT '' NOT NULL,
  `last_modified` text,
  `nav_path` text DEFAULT '' NOT NULL,
  FOREIGN KEY (`snapshot_id`) REFERENCES `ci_structure_snapshots`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_structure_nodes_url_idx`
  ON `ci_structure_nodes` (`snapshot_id`,`normalized_url`);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `ci_structure_nodes_immutable_update`
BEFORE UPDATE ON `ci_structure_nodes`
BEGIN
  SELECT RAISE(ABORT, 'ci_structure_nodes rows are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `ci_structure_nodes_immutable_delete`
BEFORE DELETE ON `ci_structure_nodes`
BEGIN
  SELECT RAISE(ABORT, 'ci_structure_nodes rows are immutable');
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_node_mappings` (
  `id` text PRIMARY KEY NOT NULL,
  `snapshot_id` text NOT NULL,
  `node_id` text,
  `branch_key` text,
  `row_kind` text NOT NULL CHECK (`row_kind` IN ('mapping','taxonomy','documented_not_marketed','marketed_not_documented','unmapped','coverage')),
  `mapped_to_kind` text,
  `mapped_to_id` text,
  `confidence` integer,
  `reason` text DEFAULT '' NOT NULL,
  `payload_json` text DEFAULT '{}' NOT NULL,
  `task_id` text,
  `provider_id` text,
  `model_id` text,
  `schema_version` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`snapshot_id`) REFERENCES `ci_structure_snapshots`(`id`),
  FOREIGN KEY (`node_id`) REFERENCES `ci_structure_nodes`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_node_mappings_snapshot_idx` ON `ci_node_mappings` (`snapshot_id`,`row_kind`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_hypotheses` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `snapshot_id` text,
  `operation_id` text,
  `origin` text NOT NULL CHECK (`origin` IN ('ai','manual','deterministic')),
  `statement` text NOT NULL,
  `confirm_if` text DEFAULT '' NOT NULL,
  `refute_if` text DEFAULT '' NOT NULL,
  `expected_stage` text,
  `expected_reliability` text DEFAULT 'C' NOT NULL,
  `expected_claim_type` integer DEFAULT 1 NOT NULL,
  `mapping_node_ids_json` text DEFAULT '[]' NOT NULL,
  `state` text NOT NULL CHECK (`state` IN (
    'proposed','approved','testing','strong','weak','refuted','inconclusive','accepted','rejected','expired'
  )),
  `approval_json` text,
  `review_json` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`snapshot_id`) REFERENCES `ci_structure_snapshots`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_hypotheses_company_idx` ON `ci_hypotheses` (`company_id`,`state`,`created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_hypothesis_pages` (
  `id` text PRIMARY KEY NOT NULL,
  `hypothesis_id` text NOT NULL,
  `node_id` text,
  `url` text NOT NULL,
  `origin` text NOT NULL CHECK (`origin` IN ('hypothesis','manual')),
  `why_selected` text NOT NULL,
  `approved` integer DEFAULT 0 NOT NULL,
  `collection_status` text DEFAULT 'pending' NOT NULL CHECK (`collection_status` IN ('pending','collected','failed')),
  `safe_error_code` text,
  `manifest_id` text,
  `evidence_id` text,
  `transport` text,
  FOREIGN KEY (`hypothesis_id`) REFERENCES `ci_hypotheses`(`id`),
  FOREIGN KEY (`node_id`) REFERENCES `ci_structure_nodes`(`id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_hypothesis_pages_hypothesis_idx` ON `ci_hypothesis_pages` (`hypothesis_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_hypothesis_verdicts` (
  `id` text PRIMARY KEY NOT NULL,
  `hypothesis_id` text NOT NULL,
  `verdict` text NOT NULL CHECK (`verdict` IN ('strong','weak','refuted','inconclusive')),
  `stated_verdict` text NOT NULL,
  `confidence` integer NOT NULL,
  `quotes_json` text DEFAULT '{}' NOT NULL,
  `rationale` text DEFAULT '' NOT NULL,
  `rejections_json` text DEFAULT '[]' NOT NULL,
  `task_id` text,
  `provider_id` text,
  `model_id` text,
  `schema_version` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`hypothesis_id`) REFERENCES `ci_hypotheses`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_hypothesis_verdicts_hypothesis_idx` ON `ci_hypothesis_verdicts` (`hypothesis_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_capture_settings` (
  `id` integer PRIMARY KEY NOT NULL CHECK (`id` = 1),
  `selected_tool` text NOT NULL CHECK (`selected_tool` IN ('firecrawl','browserless')),
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_scan_policy_acknowledgements` (
  `id` text PRIMARY KEY NOT NULL,
  `policy_version` text NOT NULL,
  `acknowledged_by` text NOT NULL,
  `acknowledged_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_host_access` (
  `host` text PRIMARY KEY NOT NULL,
  `level` integer DEFAULT 0 NOT NULL CHECK (`level` BETWEEN 0 AND 3),
  `level_expires_at` integer,
  `consecutive_failures` integer DEFAULT 0 NOT NULL,
  `blocked_until` integer,
  `last_request_at` integer,
  `day_key` text DEFAULT '' NOT NULL,
  `day_count` integer DEFAULT 0 NOT NULL,
  `do_not_scan` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_host_escalations` (
  `id` text PRIMARY KEY NOT NULL,
  `host` text NOT NULL,
  `from_level` integer NOT NULL,
  `to_level` integer NOT NULL,
  `reason` text NOT NULL,
  `operation_id` text,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_host_escalations_host_idx` ON `ci_host_escalations` (`host`,`created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_declared_hosts` (
  `company_id` text NOT NULL,
  `host` text NOT NULL,
  `note` text NOT NULL,
  `declared_by` text NOT NULL,
  `declared_at` text NOT NULL,
  PRIMARY KEY (`company_id`,`host`),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`)
);
--> statement-breakpoint
ALTER TABLE `ci_scan_manifest` ADD COLUMN `origin` text;
--> statement-breakpoint
ALTER TABLE `ci_scan_manifest` ADD COLUMN `hypothesis_id` text;
--> statement-breakpoint
ALTER TABLE `ci_scan_manifest` ADD COLUMN `why_selected` text;
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `discovered_via` text;
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `hypothesis_id` text;
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `why_selected` text;
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `last_snapshot_id` text;
