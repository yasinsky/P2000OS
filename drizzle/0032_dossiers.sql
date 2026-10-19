-- Company dossier (docs/market-dossier-implementation-plan.md, section 3 and 5.A).
-- Additive and forward-only. ci_evidence stays untouched.

-- One row per composed version, append-only like ci_briefs: a recomposition adds a
-- version and marks the previous one superseded. inputs_json records exactly what the
-- version was built from (evidence, knowledge, signal, event, insight and source ids,
-- generation versions); no_material_change is set when the material inputs equal the
-- previous version's.
CREATE TABLE IF NOT EXISTS `ci_dossiers` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `version` integer NOT NULL,
  `status` text DEFAULT 'active' NOT NULL CHECK (`status` IN ('active','superseded')),
  `title` text NOT NULL,
  `markdown` text NOT NULL,
  `composition_mode` text DEFAULT 'deterministic' NOT NULL CHECK (`composition_mode` IN ('deterministic','ai_prose')),
  `composed_at` text NOT NULL,
  `operation_id` text,
  `inputs_json` text DEFAULT '{}' NOT NULL,
  `no_material_change` integer DEFAULT 0 NOT NULL,
  `supersedes_id` text,
  `company_status` text DEFAULT 'active' NOT NULL,
  `prose_report_json` text DEFAULT '{}' NOT NULL,
  `provider_id` text,
  `model_id` text,
  `policy_version` text,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`supersedes_id`) REFERENCES `ci_dossiers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_dossiers_company_version_idx` ON `ci_dossiers` (`company_id`,`version`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_dossiers_status_idx` ON `ci_dossiers` (`status`,`composed_at`);
--> statement-breakpoint

-- Sections of one version: audience tags (D8 open: tags only, no role views),
-- the deterministic readiness verdict, the gap list when insufficient, freshness
-- (newest cited evidence and whether it is older than the section window, D2),
-- and the structured body the UI renders (items, cited prose groups, citations).
CREATE TABLE IF NOT EXISTS `ci_dossier_sections` (
  `dossier_id` text NOT NULL,
  `section_key` text NOT NULL,
  `position` integer NOT NULL,
  `title` text NOT NULL,
  `audience_tags_json` text DEFAULT '[]' NOT NULL,
  `readiness` text NOT NULL CHECK (`readiness` IN ('ready','insufficient')),
  `gaps_json` text DEFAULT '[]' NOT NULL,
  `newest_evidence_at` text,
  `window_days` integer NOT NULL,
  `stale` integer DEFAULT 0 NOT NULL,
  `prose_mode` text DEFAULT 'deterministic' NOT NULL CHECK (`prose_mode` IN ('deterministic','ai','unresolved')),
  `body_json` text DEFAULT '{}' NOT NULL,
  PRIMARY KEY (`dossier_id`, `section_key`),
  FOREIGN KEY (`dossier_id`) REFERENCES `ci_dossiers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

-- The exact citation set of a version: evidence id, the exact excerpt (validated
-- against the stored normalized evidence text before insert) and the section.
CREATE TABLE IF NOT EXISTS `ci_dossier_evidence` (
  `dossier_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  `section_key` text NOT NULL,
  `excerpt` text NOT NULL,
  PRIMARY KEY (`dossier_id`, `evidence_id`, `section_key`),
  FOREIGN KEY (`dossier_id`) REFERENCES `ci_dossiers`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_dossier_evidence_evidence_idx` ON `ci_dossier_evidence` (`evidence_id`);
