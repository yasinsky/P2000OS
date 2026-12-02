-- Look-alikes: sites a person (or the identity check) decided are another organisation with a similar name. Remembered per company
-- and per site, so a search does not offer the same wrong site again. Additive and forward-only.
CREATE TABLE IF NOT EXISTS `ci_company_lookalikes` (
  `company_id` text NOT NULL,
  `host` text NOT NULL,
  `url` text NOT NULL,
  `reason` text NOT NULL,
  `decided_by` text NOT NULL,
  `created_at` text NOT NULL,
  PRIMARY KEY (`company_id`, `host`)
);
