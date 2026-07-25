CREATE TABLE `cost_issues` (
	`id` text PRIMARY KEY NOT NULL,
	`detected_at` text NOT NULL,
	`resolved_at` text,
	`severity` text NOT NULL,
	`issue_type` text NOT NULL,
	`component` text NOT NULL,
	`message` text NOT NULL,
	`event_id` text,
	`impact_usd` real,
	`status` text DEFAULT 'open' NOT NULL,
	`metadata_json` text
);
--> statement-breakpoint
CREATE INDEX `issues_status_severity_idx` ON `cost_issues` (`status`,`severity`);--> statement-breakpoint
CREATE INDEX `issues_event_idx` ON `cost_issues` (`event_id`);--> statement-breakpoint
CREATE TABLE `fixed_costs` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`vendor` text NOT NULL,
	`module` text,
	`amount_usd` real NOT NULL,
	`cadence` text NOT NULL,
	`effective_from` text NOT NULL,
	`effective_to` text,
	`allocation_method` text DEFAULT 'monthly' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `fixed_costs_effective_idx` ON `fixed_costs` (`effective_from`,`effective_to`);--> statement-breakpoint
CREATE TABLE `rate_cards` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`version` text NOT NULL,
	`input_per_million_usd` real DEFAULT 0 NOT NULL,
	`output_per_million_usd` real DEFAULT 0 NOT NULL,
	`cached_input_per_million_usd` real DEFAULT 0 NOT NULL,
	`per_request_usd` real DEFAULT 0 NOT NULL,
	`effective_from` text NOT NULL,
	`effective_to` text,
	`source_url` text,
	`verified_at` text,
	`status` text DEFAULT 'active' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rate_cards_version_unique` ON `rate_cards` (`version`);--> statement-breakpoint
CREATE INDEX `rates_lookup_idx` ON `rate_cards` (`provider`,`model`,`effective_from`);--> statement-breakpoint
CREATE INDEX `rates_status_idx` ON `rate_cards` (`status`);--> statement-breakpoint
CREATE TABLE `usage_events` (
	`event_id` text PRIMARY KEY NOT NULL,
	`occurred_at` text NOT NULL,
	`received_at` text NOT NULL,
	`module` text NOT NULL,
	`workflow` text NOT NULL,
	`task` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`environment` text DEFAULT 'production' NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`cached_input_tokens` integer DEFAULT 0 NOT NULL,
	`tool_cost_usd` real DEFAULT 0 NOT NULL,
	`calculated_cost_usd` real,
	`provider_reported_cost_usd` real,
	`confirmed_cost_usd` real,
	`cost_status` text NOT NULL,
	`rate_version` text,
	`fx_rate_usd_sek` real,
	`calculation_json` text,
	`success` integer,
	`latency_ms` integer,
	`unresolved_reason` text,
	`metadata_json` text
);
--> statement-breakpoint
CREATE INDEX `usage_occurred_at_idx` ON `usage_events` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `usage_provider_model_idx` ON `usage_events` (`provider`,`model`);--> statement-breakpoint
CREATE INDEX `usage_module_workflow_idx` ON `usage_events` (`module`,`workflow`);--> statement-breakpoint
CREATE INDEX `usage_cost_status_idx` ON `usage_events` (`cost_status`);