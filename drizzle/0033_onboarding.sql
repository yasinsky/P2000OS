-- Onboarding: own company first (docs/market-dossier-implementation-plan.md, section 3, 5.C).
-- Additive and forward-only. Competitor candidates get their own table rather than
-- manifest rows: the manifest is keyed by scan and URL, while a candidate is a
-- company that may not have a scan yet (plan section 3, notes).

CREATE TABLE IF NOT EXISTS `ci_competitor_candidates` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `normalized_domain` text NOT NULL,
  `website_url` text NOT NULL,
  -- Distinct discovery methods that produced this candidate (corroboration = their count).
  `methods_json` text DEFAULT '[]' NOT NULL,
  -- Raw sightings across all methods and queries.
  `occurrence_count` integer DEFAULT 1 NOT NULL,
  -- [{ url, title, method, query? }]: where the candidate was seen.
  `citations_json` text DEFAULT '[]' NOT NULL,
  `state` text DEFAULT 'suggested' NOT NULL
    CHECK (`state` IN ('suggested','added','ignored')),
  `company_id` text,
  `operation_id` text,
  `created_at` text NOT NULL,
  `decided_at` text,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_competitor_candidates_domain_idx` ON `ci_competitor_candidates` (`normalized_domain`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_competitor_candidates_state_idx` ON `ci_competitor_candidates` (`state`, `created_at`);
--> statement-breakpoint

-- One row (id = 1). The five checks are always recomputed from stored records; this
-- row only remembers when onboarding was first completed and per-step notes.
CREATE TABLE IF NOT EXISTS `ci_onboarding_state` (
  `id` integer PRIMARY KEY NOT NULL CHECK (`id` = 1),
  `steps_json` text DEFAULT '{}' NOT NULL,
  `completed_at` text,
  `updated_at` text NOT NULL
);
