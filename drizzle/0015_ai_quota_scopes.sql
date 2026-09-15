ALTER TABLE `ai_task_runs` ADD COLUMN `framework_id` text;
--> statement-breakpoint
UPDATE `ai_task_runs`
SET `framework_id` = CASE
  WHEN `workflow_id` LIKE 'ci-company-profile-%'
    THEN 'competitor-intelligence:profile-scan'
  WHEN `workflow_id` LIKE 'ci-evidence-profile-proposal-%'
    THEN 'competitor-intelligence:evidence-profile-proposal'
  ELSE `framework_id`
END
WHERE `framework_id` IS NULL
  AND `module_id` = 'competitor-intelligence'
  AND `task_kind` = 'extraction'
  AND (
    `workflow_id` LIKE 'ci-company-profile-%'
    OR `workflow_id` LIKE 'ci-evidence-profile-proposal-%'
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ai_task_runs_framework_idx` ON `ai_task_runs` (`framework_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ai_quota_scopes` (
  `id` text PRIMARY KEY NOT NULL,
  `scope_type` text NOT NULL CHECK (`scope_type` IN ('framework', 'task_kind')),
  `scope_id` text NOT NULL,
  `window_hours` integer NOT NULL DEFAULT 24,
  `quota_usd_micros` integer,
  `suggested_usd_micros` integer,
  `suggested_at` text,
  `sample_size_at_suggestion` integer,
  `calibration_state` text NOT NULL DEFAULT 'calibrating'
    CHECK (`calibration_state` IN ('calibrating', 'suggested', 'accepted', 'custom')),
  `suggestion_dismissed_until` text,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ai_quota_scopes_scope_idx`
  ON `ai_quota_scopes` (`scope_type`, `scope_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ai_task_attempts_completed_idx`
  ON `ai_task_attempts` (`completed_at`);
