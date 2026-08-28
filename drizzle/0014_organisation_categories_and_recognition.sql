ALTER TABLE `ci_companies` ADD COLUMN `category` text DEFAULT 'competitor' NOT NULL
  CHECK (`category` IN ('competitor','industry_governance'));
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD COLUMN `website_validated_at` text;
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD COLUMN `logo_url` text;
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD COLUMN `logo_source` text
  CHECK (`logo_source` IS NULL OR `logo_source` IN ('automatic','manual'));
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD COLUMN `logo_updated_at` text;
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD COLUMN `recognition_state` text DEFAULT 'unvalidated' NOT NULL
  CHECK (`recognition_state` IN ('unvalidated','legacy','confirmed','failed'));
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD COLUMN `scan_state` text DEFAULT 'unscanned' NOT NULL
  CHECK (`scan_state` IN ('unscanned','scanning','active','failed'));
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD COLUMN `organisation_type` text;
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD COLUMN `relationships_json` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD COLUMN `update_source_urls_json` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint

-- Existing company IDs and every dependent record remain untouched. The update makes
-- the pre-category portfolio explicitly competitive without rewriting its history.
UPDATE `ci_companies`
SET `category` = 'competitor',
    `recognition_state` = CASE WHEN `website_url` IS NULL THEN 'unvalidated' ELSE 'legacy' END,
    `scan_state` = CASE
      WHEN EXISTS (
        SELECT 1 FROM `ci_company_profile_scan_runs` r
        WHERE r.`company_id` = `ci_companies`.`id`
          AND r.`status` IN ('collecting','analyzing')
      ) THEN 'scanning'
      WHEN EXISTS (
        SELECT 1 FROM `ci_company_profile_scan_runs` r
        WHERE r.`company_id` = `ci_companies`.`id`
          AND r.`status` IN ('completed','pending_review')
      ) THEN 'active'
      WHEN EXISTS (
        SELECT 1 FROM `ci_company_profile_scan_runs` r
        WHERE r.`company_id` = `ci_companies`.`id`
      ) THEN 'failed'
      ELSE 'unscanned'
    END;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `ci_companies_category_status_idx`
  ON `ci_companies` (`category`,`status`,`name`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_companies_active_domain_idx`
  ON `ci_companies` (lower(`website_url`))
  WHERE `website_url` IS NOT NULL AND `status` = 'active';
--> statement-breakpoint

INSERT OR IGNORE INTO `ci_taxonomy_terms` (`id`,`slug`,`label`,`active`) VALUES
  ('ci-tax-publication','publication','Publication',1),
  ('ci-tax-standards-guidance','standards-guidance','Standards & guidance',1),
  ('ci-tax-consultation','consultation','Consultation',1),
  ('ci-tax-regulatory-announcement','regulatory-announcement','Regulatory announcement',1),
  ('ci-tax-affiliation','affiliation','Affiliation',1),
  ('ci-tax-related-entity','related-entity','Related body',1),
  ('ci-tax-event-deadline','event-deadline','Event or deadline',1);
