-- Named things: the products, modules, projects and programmes a company calls by name, with the
-- evidence that mentions each. Additive and forward-only.
--
-- ci_named_things: one row per company and normalized name. `state` is `tracked` while the name is
-- seen, `flagged` once a "no longer appears" signal was queued for it (it is never queued twice
-- until the name shows up again), and `dismissed` when a reviewer said the absence does not matter.
-- ci_named_thing_mentions: where a name was read, with the verbatim excerpt.
-- ci_named_thing_reads: evidence already read for names, so each page is read once.

CREATE TABLE IF NOT EXISTS `ci_named_things` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `name` text NOT NULL CHECK (length(`name`) BETWEEN 2 AND 120),
  `normalized_name` text NOT NULL,
  `kind` text DEFAULT 'other' NOT NULL CHECK (`kind` IN ('product','module','project','programme','offering','other')),
  `state` text DEFAULT 'tracked' NOT NULL CHECK (`state` IN ('tracked','flagged','dismissed')),
  `first_seen_at` text NOT NULL,
  `last_seen_at` text NOT NULL,
  `flagged_at` text,
  `signal_id` text,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_named_things_company_name_idx` ON `ci_named_things` (`company_id`, `normalized_name`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_named_thing_mentions` (
  `thing_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  `excerpt` text NOT NULL,
  `created_at` text NOT NULL,
  PRIMARY KEY (`thing_id`, `evidence_id`),
  FOREIGN KEY (`thing_id`) REFERENCES `ci_named_things`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_named_thing_mentions_evidence_idx` ON `ci_named_thing_mentions` (`evidence_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_named_thing_reads` (
  `evidence_id` text PRIMARY KEY NOT NULL,
  `read_at` text NOT NULL,
  `found` integer DEFAULT 0 NOT NULL,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
