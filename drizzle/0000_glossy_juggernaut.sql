CREATE TABLE IF NOT EXISTS `budgets` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`period_type` text NOT NULL,
	`amount_micros` integer NOT NULL,
	`currency` text NOT NULL,
	`warning_thresholds_json` text NOT NULL,
	`active_from` text NOT NULL,
	`active_to` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `exchange_rates` (
	`id` text PRIMARY KEY NOT NULL,
	`base_currency` text NOT NULL,
	`quote_currency` text NOT NULL,
	`rate_millionths` integer NOT NULL,
	`effective_date` text NOT NULL,
	`source` text NOT NULL,
	`source_url` text,
	`imported_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `issues` (
	`id` text PRIMARY KEY NOT NULL,
	`severity` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`project_id` text,
	`provider_id` text,
	`usage_event_id` text,
	`workflow` text,
	`suggested_action` text NOT NULL,
	`technical_details_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`detected_at` text NOT NULL,
	`resolved_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`usage_event_id`) REFERENCES `usage_events`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `models` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_id` text NOT NULL,
	`provider_model_id` text NOT NULL,
	`display_name` text NOT NULL,
	`category` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `models_provider_model_idx` ON `models` (`provider_id`,`provider_model_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `projects_slug_unique` ON `projects` (`slug`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `providers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`provider_type` text NOT NULL,
	`website_url` text,
	`status` text DEFAULT 'active' NOT NULL,
	`notes` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `providers_slug_unique` ON `providers` (`slug`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `rate_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_id` text NOT NULL,
	`model_id` text,
	`product_name` text NOT NULL,
	`billing_unit` text NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`input_rate_micros` integer,
	`cached_input_rate_micros` integer,
	`output_rate_micros` integer,
	`reasoning_rate_micros` integer,
	`unit_rate_micros` integer,
	`effective_from` text NOT NULL,
	`effective_to` text,
	`source_url` text,
	`source_note` text,
	`source_type` text NOT NULL,
	`last_verified_at` text NOT NULL,
	`status` text DEFAULT 'verified' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`model_id`) REFERENCES `models`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `rates_lookup_idx` ON `rate_versions` (`provider_id`,`model_id`,`effective_from`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_id` text,
	`name` text NOT NULL,
	`purpose` text NOT NULL,
	`category` text NOT NULL,
	`cost_classification` text NOT NULL,
	`amount_micros` integer NOT NULL,
	`currency` text NOT NULL,
	`billing_frequency` text NOT NULL,
	`start_date` text NOT NULL,
	`renewal_date` text,
	`status` text NOT NULL,
	`environment` text NOT NULL,
	`notes` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `usage_events` (
	`id` text PRIMARY KEY NOT NULL,
	`external_event_id` text NOT NULL,
	`timestamp` text NOT NULL,
	`received_at` text NOT NULL,
	`project_id` text NOT NULL,
	`module` text NOT NULL,
	`workflow` text NOT NULL,
	`task` text NOT NULL,
	`provider_id` text NOT NULL,
	`model_id` text,
	`model_name` text NOT NULL,
	`environment` text NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`cached_input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`reasoning_tokens` integer DEFAULT 0 NOT NULL,
	`image_units` integer DEFAULT 0 NOT NULL,
	`audio_units` integer DEFAULT 0 NOT NULL,
	`tool_calls` integer DEFAULT 0 NOT NULL,
	`page_count` integer DEFAULT 0 NOT NULL,
	`search_count` integer DEFAULT 0 NOT NULL,
	`browser_minutes` real DEFAULT 0 NOT NULL,
	`latency_ms` integer,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`request_id` text,
	`trace_id` text,
	`prompt_version` text,
	`estimated_cost_usd_micros` integer,
	`estimated_cost_sek_micros` integer,
	`confirmed_cost_usd_micros` integer,
	`confirmed_cost_sek_micros` integer,
	`rate_version_id` text,
	`calculation_status` text NOT NULL,
	`error_code` text,
	`error_message` text,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`raw_usage_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`model_id`) REFERENCES `models`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`rate_version_id`) REFERENCES `rate_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `usage_events_external_event_id_unique` ON `usage_events` (`external_event_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `usage_timestamp_idx` ON `usage_events` (`timestamp`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `usage_workflow_idx` ON `usage_events` (`workflow`);
