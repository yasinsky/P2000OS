CREATE TABLE IF NOT EXISTS `persona_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_json` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `persona_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`document_json` text NOT NULL
);
