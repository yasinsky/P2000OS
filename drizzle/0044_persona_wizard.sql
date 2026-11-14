-- Persona wizard: a resumable draft per persona being built (frame, uploaded document refs,
-- AI-proposed claims and the person's decisions). Documents themselves stay in persona_sources.
CREATE TABLE IF NOT EXISTS `persona_wizard_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`draft_json` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
