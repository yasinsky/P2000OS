-- Geo and language layer: where a piece of content is aimed (or where a regulation applies), the
-- language it was written in, and its English machine translation linked back to the source.
-- Markets are ids from lib/competitive-intelligence/markets.ts (not a table, so the tree can grow
-- without a migration). Every affinity keeps the cue and matched text that justify it, and a
-- person's accepted or rejected row overrides inference. Additive and forward-only; nothing reads
-- these tables to rank or score.
CREATE TABLE IF NOT EXISTS `ci_geo_affinities` (
  `id` text PRIMARY KEY NOT NULL,
  `subject_type` text NOT NULL CHECK (`subject_type` IN ('evidence','signal','event','insight','regulation','company')),
  `subject_id` text NOT NULL,
  `market_id` text NOT NULL,
  `relation` text NOT NULL CHECK (`relation` IN ('targets','applies_in','about','based_in','operates_in')),
  `cue` text NOT NULL CHECK (`cue` IN ('explicit_statement','locale_path','regulation_territory','currency','timezone','spelling','tld','company_prior','ai_relation','manual')),
  `strength` text NOT NULL CHECK (`strength` IN ('strong','moderate','weak')),
  `matched_text` text,
  `origin` text NOT NULL CHECK (`origin` IN ('rule','ai','manual')),
  `state` text NOT NULL DEFAULT 'proposed' CHECK (`state` IN ('proposed','accepted','rejected')),
  `created_at` text NOT NULL,
  UNIQUE (`subject_type`, `subject_id`, `market_id`, `relation`, `cue`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_geo_affinities_subject_idx` ON `ci_geo_affinities` (`subject_type`, `subject_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_geo_affinities_market_idx` ON `ci_geo_affinities` (`market_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_company_markets` (
  `company_id` text NOT NULL,
  `market_id` text NOT NULL,
  `role` text NOT NULL CHECK (`role` IN ('hq','operates','targets','regulates')),
  `origin` text NOT NULL CHECK (`origin` IN ('rule','ai','manual')),
  `created_at` text NOT NULL,
  PRIMARY KEY (`company_id`, `market_id`, `role`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_regulation_territories` (
  `regulation_slug` text NOT NULL,
  `market_id` text NOT NULL,
  `origin` text NOT NULL CHECK (`origin` IN ('rule','ai','manual')),
  `created_at` text NOT NULL,
  PRIMARY KEY (`regulation_slug`, `market_id`)
);
--> statement-breakpoint
-- Evidence rows are immutable, so the resolved source language lives beside them.
CREATE TABLE IF NOT EXISTS `ci_evidence_language` (
  `evidence_id` text PRIMARY KEY NOT NULL,
  `language` text NOT NULL,
  `region` text,
  `source` text NOT NULL CHECK (`source` IN ('declared','detected','ai')),
  `created_at` text NOT NULL
);
--> statement-breakpoint
-- English machine translation of a summary or excerpt. The original text stays where it is; this
-- row points at it. subject_type + subject_id + kind identify the translated text.
CREATE TABLE IF NOT EXISTS `ci_translations` (
  `id` text PRIMARY KEY NOT NULL,
  `subject_type` text NOT NULL CHECK (`subject_type` IN ('evidence','insight','signal_evidence','event_evidence')),
  `subject_id` text NOT NULL,
  `kind` text NOT NULL CHECK (`kind` IN ('summary','excerpt')),
  `source_language` text NOT NULL,
  `target_language` text NOT NULL DEFAULT 'en',
  `text_en` text NOT NULL,
  `model_version` text NOT NULL,
  `created_at` text NOT NULL,
  UNIQUE (`subject_type`, `subject_id`, `kind`, `target_language`)
);
--> statement-breakpoint
-- Which subjects the geo pass has looked at, and with which ladder version, so a backfill skips
-- finished work (including subjects that produced no cue) and can re-run when the ladder changes.
CREATE TABLE IF NOT EXISTS `ci_geo_processed` (
  `subject_type` text NOT NULL CHECK (`subject_type` IN ('evidence','signal')),
  `subject_id` text NOT NULL,
  `version` text NOT NULL,
  `processed_at` text NOT NULL,
  PRIMARY KEY (`subject_type`, `subject_id`)
);
