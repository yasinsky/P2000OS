-- Market dossier foundation (docs/market-dossier-implementation-plan.md, section 3).
-- Additive and forward-only. ci_evidence stays untouched.

-- Taxonomy terms gain a dimension: 'topic' (today's taxonomy) or 'buying_stage'
-- (the eight-stage lifecycle from the signals PRD). Stage classification rides the
-- existing ci_evidence_classifications mechanism with a buying_stage term.
ALTER TABLE `ci_taxonomy_terms` ADD COLUMN `dimension` text DEFAULT 'topic' NOT NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO `ci_taxonomy_terms` (`id`,`slug`,`label`,`active`,`dimension`) VALUES
  ('ci-stage-problem-identification','problem_identification','Problem identification',1,'buying_stage'),
  ('ci-stage-solution-exploration','solution_exploration','Solution exploration',1,'buying_stage'),
  ('ci-stage-requirements-building','requirements_building','Requirements building',1,'buying_stage'),
  ('ci-stage-supplier-selection','supplier_selection','Supplier selection',1,'buying_stage'),
  ('ci-stage-validation-consensus','validation_consensus','Validation & consensus',1,'buying_stage'),
  ('ci-stage-purchase-onboarding','purchase_onboarding','Purchase & onboarding',1,'buying_stage'),
  ('ci-stage-adoption-use','adoption_use','Adoption & use',1,'buying_stage'),
  ('ci-stage-renewal-expansion','renewal_expansion','Renewal & expansion',1,'buying_stage');
--> statement-breakpoint

-- Source register (framework D1): two-axis grade as a two-character code,
-- source reliability A-E followed by claim type 1-4 (for example 'C2').
-- reliability_grade is the deterministic default recorded when the source was
-- created (NULL for older rows: derived from the source class on read);
-- grade_override is a person's manual grade and wins when present.
ALTER TABLE `ci_sources` ADD COLUMN `reliability_grade` text
  CHECK (`reliability_grade` IS NULL OR `reliability_grade` GLOB '[A-E][1-4]');
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `grade_override` text
  CHECK (`grade_override` IS NULL OR `grade_override` GLOB '[A-E][1-4]');
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `register_note` text;
--> statement-breakpoint
ALTER TABLE `ci_sources` ADD COLUMN `monitoring_state` text DEFAULT 'monitor' NOT NULL
  CHECK (`monitoring_state` IN ('monitor','collect_once','ignore','needs_manual_access','blocked'));
--> statement-breakpoint

-- Evidence lifecycle (D7): contributing evidence is marked processed and linked to
-- what it produced. The link table is keyed so that repeating the mark is a no-op.
ALTER TABLE `ci_evidence_workflow_state` ADD COLUMN `processed_at` text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_evidence_products` (
  `evidence_id` text NOT NULL,
  `product_type` text NOT NULL,
  `product_id` text NOT NULL,
  `created_at` text NOT NULL,
  PRIMARY KEY (`evidence_id`, `product_type`, `product_id`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_evidence_products_product_idx` ON `ci_evidence_products` (`product_type`,`product_id`);
--> statement-breakpoint

-- Structured feedback events: every human decision records what was decided, why,
-- under which policy versions, and the pattern it belongs to (source class, host,
-- claim type, stage, provider, model) for the aggregation report.
ALTER TABLE `ci_feedback` ADD COLUMN `decision` text;
--> statement-breakpoint
ALTER TABLE `ci_feedback` ADD COLUMN `reason` text;
--> statement-breakpoint
ALTER TABLE `ci_feedback` ADD COLUMN `policy_versions_json` text DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE `ci_feedback` ADD COLUMN `pattern_json` text DEFAULT '{}' NOT NULL;
