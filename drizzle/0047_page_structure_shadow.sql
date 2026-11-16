-- Page structure, shadow mode (docs: page-understanding plan, phase 1). Additive and forward-only.
-- Everything here is DERIVED from ci_evidence.original_content by lib/competitive-intelligence/
-- page-structure.ts and can be rebuilt or dropped; ci_evidence is never touched and nothing reads
-- these tables yet. Block text is not duplicated (only a short preview): the full text is
-- recoverable by re-parsing the evidence, and a block is addressed by its content-hash ID.

CREATE TABLE IF NOT EXISTS `ci_page_structures` (
  `evidence_id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `canonical_url` text,
  `extractor_version` text NOT NULL,
  `template_key` text NOT NULL,
  `path_pattern` text NOT NULL,
  `skeleton_hash` text NOT NULL,
  `title` text NOT NULL DEFAULT '',
  `language` text,
  `og_type` text,
  `json_ld_types` text NOT NULL DEFAULT '',
  `noindex` integer NOT NULL DEFAULT 0 CHECK (`noindex` IN (0,1)),
  `block_count` integer NOT NULL DEFAULT 0,
  `total_chars` integer NOT NULL DEFAULT 0,
  `primary_chars` integer NOT NULL DEFAULT 0,
  `boilerplate_chars` integer NOT NULL DEFAULT 0,
  `link_count` integer NOT NULL DEFAULT 0,
  `item_count` integer NOT NULL DEFAULT 0,
  `dates_json` text NOT NULL DEFAULT '[]',
  `created_at` text NOT NULL,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_page_structures_template_idx` ON `ci_page_structures` (`company_id`,`template_key`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_page_structures_url_idx` ON `ci_page_structures` (`company_id`,`canonical_url`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ci_page_blocks` (
  `evidence_id` text NOT NULL,
  `ordinal` integer NOT NULL,
  `block_id` text NOT NULL,
  `region` text NOT NULL,
  `kind` text NOT NULL,
  `level` integer NOT NULL DEFAULT 0,
  `role` text NOT NULL,
  `simhash` text NOT NULL,
  `char_count` integer NOT NULL DEFAULT 0,
  `preview` text NOT NULL DEFAULT '',
  PRIMARY KEY (`evidence_id`, `ordinal`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_page_blocks_block_idx` ON `ci_page_blocks` (`block_id`);
--> statement-breakpoint

-- Repeated items on a listing page (blog root, changelog, forum index): the unit a later phase
-- fetches and de-duplicates, instead of re-reading the listing as prose.
CREATE TABLE IF NOT EXISTS `ci_page_items` (
  `evidence_id` text NOT NULL,
  `ordinal` integer NOT NULL,
  `group_index` integer NOT NULL DEFAULT 0,
  `title` text NOT NULL,
  `url` text,
  `date_iso` text,
  `date_precision` text CHECK (`date_precision` IS NULL OR `date_precision` IN ('day','month')),
  `teaser` text NOT NULL DEFAULT '',
  PRIMARY KEY (`evidence_id`, `ordinal`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_page_items_url_idx` ON `ci_page_items` (`url`);
--> statement-breakpoint

-- Links a reader acts on (calls to action, in-content links, contact); site chrome links are not kept.
CREATE TABLE IF NOT EXISTS `ci_page_links` (
  `evidence_id` text NOT NULL,
  `ordinal` integer NOT NULL,
  `href` text NOT NULL,
  `text` text NOT NULL DEFAULT '',
  `kind` text NOT NULL,
  `region` text NOT NULL,
  `same_site` integer CHECK (`same_site` IS NULL OR `same_site` IN (0,1)),
  `block_ordinal` integer,
  `context` text NOT NULL DEFAULT '',
  PRIMARY KEY (`evidence_id`, `ordinal`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
