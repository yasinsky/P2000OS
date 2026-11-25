-- Context layer: security and quality certifications (ISO 27001, SOC 2) are tracked and linked
-- separately from the regulations a product's features support, and a name can carry a short
-- web-researched explanation with its sources. The link table's entity kinds gain 'certification'
-- (SQLite cannot change a CHECK in place, so it is rebuilt with its rows). Additive and forward-only.
CREATE TABLE `ci_entity_links_next` (
  `subject_type` text NOT NULL CHECK (`subject_type` IN ('signal','event','knowledge_item')),
  `subject_id` text NOT NULL,
  `entity_kind` text NOT NULL CHECK (`entity_kind` IN ('product','partner','regulation','format','certification')),
  `entity_id` text NOT NULL,
  `entity_name` text NOT NULL,
  `origin` text NOT NULL CHECK (`origin` IN ('rule','ai','manual')),
  `matched_text` text,
  `created_at` text NOT NULL,
  PRIMARY KEY (`subject_type`, `subject_id`, `entity_kind`, `entity_id`)
);
--> statement-breakpoint
INSERT INTO `ci_entity_links_next` (`subject_type`, `subject_id`, `entity_kind`, `entity_id`, `entity_name`, `origin`, `matched_text`, `created_at`)
  SELECT `subject_type`, `subject_id`, `entity_kind`, `entity_id`, `entity_name`, `origin`, `matched_text`, `created_at` FROM `ci_entity_links`;
--> statement-breakpoint
DROP TABLE `ci_entity_links`;
--> statement-breakpoint
ALTER TABLE `ci_entity_links_next` RENAME TO `ci_entity_links`;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_entity_links_entity_idx` ON `ci_entity_links` (`entity_kind`,`entity_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_regulation_research` (
  `slug` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `summary` text NOT NULL,
  `sources_json` text NOT NULL DEFAULT '[]',
  `researched_at` text NOT NULL
);
