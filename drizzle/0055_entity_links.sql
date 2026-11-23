-- Context layer, first slice: partners and the links from changes to products and partners
-- (proposal: temporal and contextual intelligence, layer 3). Additive and forward-only.
-- A partner is proposed from the text of a statement and only counts once a person accepts it;
-- a link records which product or accepted partner a signal, event or knowledge item mentions.
-- Products are not stored here: they are derived from site structure and linked by URL key.
-- Nothing reads these tables yet.

CREATE TABLE IF NOT EXISTS `ci_company_partners` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `name` text NOT NULL,
  `normalized_name` text NOT NULL,
  `relationship` text NOT NULL DEFAULT 'partner' CHECK (`relationship` IN ('partner','investor','customer','integration','acquisition','other')),
  `state` text NOT NULL DEFAULT 'proposed' CHECK (`state` IN ('proposed','accepted','rejected')),
  `origin` text NOT NULL CHECK (`origin` IN ('ai','rule','manual')),
  `statement_type` text CHECK (`statement_type` IS NULL OR `statement_type` IN ('signal','event','knowledge_item')),
  `statement_id` text,
  `excerpt` text,
  `confidence` integer CHECK (`confidence` IS NULL OR `confidence` BETWEEN 0 AND 100),
  `rationale` text,
  `created_at` text NOT NULL,
  `reviewed_at` text,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_company_partners_name_idx` ON `ci_company_partners` (`company_id`,`normalized_name`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_company_partners_state_idx` ON `ci_company_partners` (`company_id`,`state`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ci_entity_links` (
  `subject_type` text NOT NULL CHECK (`subject_type` IN ('signal','event','knowledge_item')),
  `subject_id` text NOT NULL,
  `entity_kind` text NOT NULL CHECK (`entity_kind` IN ('product','partner')),
  `entity_id` text NOT NULL,
  `entity_name` text NOT NULL,
  `origin` text NOT NULL CHECK (`origin` IN ('rule','ai','manual')),
  `matched_text` text,
  `created_at` text NOT NULL,
  PRIMARY KEY (`subject_type`, `subject_id`, `entity_kind`, `entity_id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_entity_links_entity_idx` ON `ci_entity_links` (`entity_kind`,`entity_id`);
