-- Page types and templates (page-understanding plan, phase 2). Additive and forward-only.
-- A template is a page layout on one company's site: URL path pattern + layout skeleton, so every
-- post of a blog shares one template and a model decides its type once, not once per page.
-- Derived data only: nothing here is read by the product yet and ci_evidence is untouched.

CREATE TABLE IF NOT EXISTS `ci_page_templates` (
  `company_id` text NOT NULL,
  `template_key` text NOT NULL,
  `path_pattern` text NOT NULL DEFAULT '',
  `page_type` text NOT NULL,
  `confidence` real NOT NULL DEFAULT 0,
  -- heuristic: deterministic guess (may be replaced by a newer heuristic run);
  -- ai / manual: settled, never overwritten by a heuristic.
  `source` text NOT NULL DEFAULT 'heuristic' CHECK (`source` IN ('heuristic','ai','manual')),
  `signals_json` text NOT NULL DEFAULT '[]',
  `rationale` text NOT NULL DEFAULT '',
  `model_id` text,
  `example_evidence_id` text,
  `hit_count` integer NOT NULL DEFAULT 1,
  `first_seen_at` text NOT NULL,
  `last_seen_at` text NOT NULL,
  `classified_at` text,
  PRIMARY KEY (`company_id`, `template_key`),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_page_templates_uncertain_idx` ON `ci_page_templates` (`source`,`confidence`,`hit_count`);
--> statement-breakpoint

ALTER TABLE `ci_page_structures` ADD COLUMN `page_type` text;
--> statement-breakpoint
ALTER TABLE `ci_page_structures` ADD COLUMN `page_type_confidence` real;
--> statement-breakpoint
ALTER TABLE `ci_page_structures` ADD COLUMN `page_type_source` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_page_structures_type_idx` ON `ci_page_structures` (`company_id`,`page_type`);
