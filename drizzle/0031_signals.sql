-- Signals, buying stage and the confidence loop (docs/market-dossier-implementation-plan.md,
-- section 3 and 5.D). Additive and forward-only. ci_evidence stays untouched.

-- A signal is a statement made meaningful by its context relations. State follows the
-- shared review label set: proposed (awaiting review), accepted, edited (accepted with a
-- reviewer's rewording), rejected. A candidate the reviewer confirms as "same as an existing
-- signal" is closed as rejected with merged_into_id set; its evidence becomes an occurrence
-- of the existing signal, never a second signal.
CREATE TABLE IF NOT EXISTS `ci_signals` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `statement` text NOT NULL,
  `normalized_statement` text NOT NULL,
  `claim_type` integer NOT NULL CHECK (`claim_type` IN (1,2,3,4)),
  `confidence` integer NOT NULL DEFAULT 0 CHECK (`confidence` BETWEEN 0 AND 100),
  `rationale` text NOT NULL DEFAULT '',
  `state` text NOT NULL DEFAULT 'proposed' CHECK (`state` IN ('proposed','accepted','edited','rejected')),
  `stage_prior` text,
  `stage_ai` text,
  `operation_id` text,
  `scan_id` text,
  `matches_signal_id` text,
  `merged_into_id` text,
  `original_statement` text,
  `rejection_reason` text,
  `provider_id` text,
  `model_id` text,
  `extraction_version` text,
  `created_at` text NOT NULL,
  `reviewed_at` text,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`matches_signal_id`) REFERENCES `ci_signals`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`merged_into_id`) REFERENCES `ci_signals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_signals_company_state_idx` ON `ci_signals` (`company_id`,`state`,`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_signals_operation_idx` ON `ci_signals` (`operation_id`);
--> statement-breakpoint

-- Every signal cites at least one stored excerpt, resolved server-side from an evidence span.
-- is_occurrence = 1 marks evidence added by corroboration (the same claim seen on another
-- page); the evidence that created the signal has is_occurrence = 0.
CREATE TABLE IF NOT EXISTS `ci_signal_evidence` (
  `signal_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  `span_id` text NOT NULL,
  `excerpt` text NOT NULL,
  `claim` text,
  `is_occurrence` integer NOT NULL DEFAULT 0 CHECK (`is_occurrence` IN (0,1)),
  `created_at` text NOT NULL,
  PRIMARY KEY (`signal_id`, `evidence_id`, `span_id`),
  FOREIGN KEY (`signal_id`) REFERENCES `ci_signals`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_signal_evidence_evidence_idx` ON `ci_signal_evidence` (`evidence_id`);
--> statement-breakpoint

-- Typed context relations from a controlled list. buying_stage and taxonomy_term values are
-- seeded slugs, persona ref_id is a Personas module id, event ref_id is a ci_events id.
CREATE TABLE IF NOT EXISTS `ci_signal_relations` (
  `signal_id` text NOT NULL,
  `relation_type` text NOT NULL CHECK (`relation_type` IN ('role','persona','segment','geography','time_context','buying_stage','taxonomy_term','event')),
  `value` text NOT NULL,
  `ref_id` text,
  PRIMARY KEY (`signal_id`, `relation_type`, `value`),
  FOREIGN KEY (`signal_id`) REFERENCES `ci_signals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_signal_relations_lookup_idx` ON `ci_signal_relations` (`relation_type`,`value`);
--> statement-breakpoint

-- Buying stage on evidence: the deterministic prior and the AI result side by side. Neither is
-- overwritten by a user correction; a correction changes the classification row and writes
-- feedback only. effective_* is what the classification row held when the pipeline ran.
CREATE TABLE IF NOT EXISTS `ci_evidence_stage` (
  `evidence_id` text PRIMARY KEY NOT NULL,
  `prior_slug` text,
  `prior_rule` text,
  `prior_confidence` real,
  `prior_version` text,
  `ai_slug` text,
  `ai_confidence` real,
  `ai_excerpt` text,
  `effective_slug` text,
  `effective_confidence` real,
  `agreement` text,
  `operation_id` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_evidence_stage_effective_idx` ON `ci_evidence_stage` (`effective_slug`);
