-- Slack connector: send a file to the PMM OS bot, confirm the recognised details, add it to Dataset Files.
-- The first four tables are read from the admin database only (like app_users): they say which Slack
-- team is installed and which signed-in person a Slack user is. Drafts live in each workspace's database.
CREATE TABLE IF NOT EXISTS `slack_installations` (
  `team_id` text PRIMARY KEY NOT NULL,
  `team_name` text,
  `bot_user_id` text,
  `ciphertext` text NOT NULL,
  `iv` text NOT NULL,
  `installed_by_email` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `slack_user_links` (
  `team_id` text NOT NULL,
  `slack_user_id` text NOT NULL,
  `email` text NOT NULL,
  `linked_at` text NOT NULL,
  PRIMARY KEY (`team_id`, `slack_user_id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `slack_user_links_email_idx` ON `slack_user_links` (`email`);
--> statement-breakpoint
-- One-time codes that let a Slack user link themselves from inside the signed-in app. Only the hash is kept.
CREATE TABLE IF NOT EXISTS `slack_link_codes` (
  `code_hash` text PRIMARY KEY NOT NULL,
  `team_id` text NOT NULL,
  `slack_user_id` text NOT NULL,
  `expires_at` text NOT NULL
);
--> statement-breakpoint
-- Slack redelivers events it thinks were missed; each event id is handled once.
CREATE TABLE IF NOT EXISTS `slack_events` (
  `event_id` text PRIMARY KEY NOT NULL,
  `received_at` text NOT NULL
);
--> statement-breakpoint
-- A converted file waiting for the person's confirmation in Slack. Nothing here is evidence yet.
CREATE TABLE IF NOT EXISTS `slack_intake_drafts` (
  `id` text PRIMARY KEY NOT NULL,
  `team_id` text NOT NULL,
  `channel_id` text NOT NULL,
  `slack_user_id` text NOT NULL,
  `message_ts` text,
  `draft_json` text NOT NULL,
  `state` text NOT NULL DEFAULT 'pending',
  `evidence_id` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
