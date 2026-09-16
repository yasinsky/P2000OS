-- Industry governance insights reuse ci_insights. These nullable columns stay NULL for
-- competitor-category insights and carry compliance framing for governance-category ones.
ALTER TABLE `ci_insights` ADD COLUMN `effective_date` text;
--> statement-breakpoint
ALTER TABLE `ci_insights` ADD COLUMN `jurisdiction` text;
--> statement-breakpoint
ALTER TABLE `ci_insights` ADD COLUMN `applicability` text;
--> statement-breakpoint
ALTER TABLE `ci_insights` ADD COLUMN `compliance_type` text
  CHECK (`compliance_type` IS NULL OR `compliance_type` IN ('mandatory','guidance','consultation','informational'));
--> statement-breakpoint
ALTER TABLE `ci_insights` ADD COLUMN `detected_language` text;
--> statement-breakpoint

-- Official sources are regulators, standards bodies and similar authorities. Governance
-- briefs cannot reach "ready" without at least one evidence item from such a source.
ALTER TABLE `ci_sources` ADD COLUMN `is_official_source` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `ci_evidence` ADD COLUMN `is_official_source` integer DEFAULT 0 NOT NULL;
