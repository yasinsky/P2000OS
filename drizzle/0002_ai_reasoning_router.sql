CREATE TABLE IF NOT EXISTS `ai_task_runs` (
  `task_id` text PRIMARY KEY NOT NULL,
  `project_id` text NOT NULL,
  `module_id` text NOT NULL,
  `workflow_id` text NOT NULL,
  `task_kind` text NOT NULL,
  `output_format` text NOT NULL,
  `quality_tier` text NOT NULL,
  `policy_version` text NOT NULL,
  `normalized_constraints_json` text NOT NULL,
  `candidates_json` text NOT NULL,
  `execution_plan_json` text,
  `selected_provider_id` text,
  `selected_model_id` text,
  `final_status` text,
  `final_failure_code` text,
  `total_estimated_cost_usd_micros` integer,
  `total_reported_cost_usd_micros` integer,
  `total_latency_ms` integer,
  `feedback_token_hash` text NOT NULL,
  `created_at` text NOT NULL,
  `completed_at` text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ai_task_runs_module_kind_idx` ON `ai_task_runs` (`module_id`,`task_kind`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ai_task_runs_model_idx` ON `ai_task_runs` (`selected_provider_id`,`selected_model_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ai_task_runs_created_idx` ON `ai_task_runs` (`created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ai_task_attempts` (
  `id` text PRIMARY KEY NOT NULL,
  `task_id` text NOT NULL,
  `attempt_number` integer NOT NULL,
  `attempt_type` text NOT NULL,
  `provider_id` text NOT NULL,
  `model_id` text NOT NULL,
  `candidate_score_json` text,
  `routing_reason` text NOT NULL,
  `started_at` text NOT NULL,
  `completed_at` text NOT NULL,
  `input_tokens` integer,
  `cached_input_tokens` integer,
  `output_tokens` integer,
  `estimated_cost_usd_micros` integer,
  `reported_cost_usd_micros` integer,
  `latency_ms` integer NOT NULL,
  `provider_result_status` text NOT NULL,
  `validation_passed` integer NOT NULL,
  `validation_json` text NOT NULL,
  `failure_category` text,
  `retry_reason` text,
  FOREIGN KEY (`task_id`) REFERENCES `ai_task_runs`(`task_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ai_task_attempts_task_number_idx` ON `ai_task_attempts` (`task_id`,`attempt_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ai_task_attempts_performance_idx` ON `ai_task_attempts` (`provider_id`,`model_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ai_task_feedback` (
  `id` text PRIMARY KEY NOT NULL,
  `task_id` text NOT NULL,
  `module_id` text NOT NULL,
  `outcome` text NOT NULL,
  `scores_json` text DEFAULT '{}' NOT NULL,
  `reason_codes_json` text DEFAULT '[]' NOT NULL,
  `comments` text,
  `edited_output_provided` integer,
  `edit_distance_estimate` real,
  `metadata_json` text DEFAULT '{}' NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`task_id`) REFERENCES `ai_task_runs`(`task_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ai_task_feedback_task_idx` ON `ai_task_feedback` (`task_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ai_task_feedback_module_outcome_idx` ON `ai_task_feedback` (`module_id`,`outcome`);
