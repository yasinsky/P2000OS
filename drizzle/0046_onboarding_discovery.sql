-- Competitor discovery v2: relevance ranking and discovery direction.
-- Additive and forward-only.

-- 0 to 100: how directly the candidate competes with the own product, and one sentence why.
ALTER TABLE `ci_competitor_candidates` ADD `relevance_score` integer;
--> statement-breakpoint
ALTER TABLE `ci_competitor_candidates` ADD `relevance_reason` text;
--> statement-breakpoint
-- { profile: { category, summary, audience, searchPhrases }, seeds: [names the person entered], regulated: bool|null }
ALTER TABLE `ci_onboarding_state` ADD `discovery_json` text DEFAULT '{}' NOT NULL;
