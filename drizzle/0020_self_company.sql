ALTER TABLE `ci_companies` ADD COLUMN `is_self` integer DEFAULT 0 NOT NULL
  CHECK (`is_self` IN (0,1));
--> statement-breakpoint
-- At most one company can be "Self" (your own company, the reference in comparisons).
CREATE UNIQUE INDEX `ci_companies_single_self_idx` ON `ci_companies` (`is_self`) WHERE `is_self` = 1;
