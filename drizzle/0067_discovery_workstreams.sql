-- Content discovery workstreams: one row per company and lane that tracks AI-proposed sources or
-- downloadable assets from proposal through the person's confirmation, any manual step, and the
-- saved evidence. History lives in an append-only event log. Additive and forward-only; evidence
-- itself is never modified.
CREATE TABLE IF NOT EXISTS `ci_discovery_workstreams` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `lane` text NOT NULL CHECK (`lane` IN ('release_notes','customer_cases','gated_downloads')),
  `state` text NOT NULL CHECK (`state` IN ('proposed','awaiting_confirm','monitoring','awaiting_manual','awaiting_file','done','dismissed','snoozed','stale','failed')),
  `origin` text NOT NULL CHECK (`origin` IN ('onboarding','on_demand','monthly','slack')),
  -- Candidates the run found, with why each was chosen and its rank.
  `proposal_json` text DEFAULT '[]' NOT NULL,
  -- What the person confirmed: a source id, or the chosen assets.
  `chosen_json` text DEFAULT '[]' NOT NULL,
  -- The manual detour: registered intake tag (stored in the capture-address service) and the vendor domains expected to send.
  `intake_tag_id` text,
  `expected_sender_domains_json` text DEFAULT '[]' NOT NULL,
  `expires_at` text,
  `snoozed_until` text,
  `dismissed_reason` text CHECK (`dismissed_reason` IN ('excluded_by_user','not_published')),
  `operation_id` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`),
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`),
  UNIQUE (`company_id`, `lane`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_discovery_workstreams_state_idx`
  ON `ci_discovery_workstreams` (`state`, `updated_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_discovery_events` (
  `id` text PRIMARY KEY NOT NULL,
  `workstream_id` text NOT NULL,
  `kind` text NOT NULL,
  `from_state` text,
  `to_state` text,
  `detail_json` text DEFAULT '{}' NOT NULL,
  `occurred_at` text NOT NULL,
  FOREIGN KEY (`workstream_id`) REFERENCES `ci_discovery_workstreams`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_discovery_events_workstream_idx`
  ON `ci_discovery_events` (`workstream_id`, `occurred_at`);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `ci_discovery_events_immutable_update`
BEFORE UPDATE ON `ci_discovery_events`
BEGIN
  SELECT RAISE(ABORT, 'ci_discovery_events rows are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `ci_discovery_events_immutable_delete`
BEFORE DELETE ON `ci_discovery_events`
BEGIN
  SELECT RAISE(ABORT, 'ci_discovery_events rows are immutable');
END;
--> statement-breakpoint
-- Which evidence a workstream produced: the arriving email, the landing page, the saved file.
CREATE TABLE IF NOT EXISTS `ci_discovery_evidence` (
  `workstream_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  `role` text NOT NULL CHECK (`role` IN ('email','landing_page','file','source_page')),
  `linked_at` text NOT NULL,
  PRIMARY KEY (`workstream_id`, `evidence_id`),
  FOREIGN KEY (`workstream_id`) REFERENCES `ci_discovery_workstreams`(`id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`)
);
