-- Manual product curation on a company profile. Additive and forward-only.
-- state: 'excluded' (wrong company or not relevant; hidden and kept out of discovery),
--        'edited' (manual name/tagline over a scanned product), 'added' (a product a person listed).
-- url_key matches company-products.ts key(): host without www + lower-cased path without trailing slash.

CREATE TABLE IF NOT EXISTS `ci_company_product_overrides` (
  `company_id` text NOT NULL REFERENCES `ci_companies`(`id`) ON DELETE CASCADE,
  `url_key` text NOT NULL,
  `url` text NOT NULL,
  `state` text NOT NULL CHECK (`state` IN ('excluded','edited','added')),
  `name` text,
  `tagline` text,
  `reason` text CHECK (`reason` IS NULL OR `reason` IN ('wrong_company','not_relevant')),
  `updated_at` text NOT NULL,
  PRIMARY KEY (`company_id`, `url_key`)
);
