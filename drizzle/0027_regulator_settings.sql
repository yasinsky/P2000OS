-- Per-regulator settings that the company profile does not carry: display code, jurisdiction and the
-- background scan cadence used by the daily Cron Trigger. A regulator without a row is "Off".
CREATE TABLE IF NOT EXISTS `ci_regulator_settings` (
  `company_id` text PRIMARY KEY NOT NULL,
  `short_code` text,
  `jurisdiction` text,
  `scan_cadence` text NOT NULL DEFAULT 'off' CHECK (`scan_cadence` IN ('off', 'daily', 'weekly', 'automatic')),
  `last_scheduled_run_at` text,
  `last_scheduled_run_summary` text,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`)
);
