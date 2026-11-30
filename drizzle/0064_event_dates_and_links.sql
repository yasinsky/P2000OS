-- Events with several dates, and verified links between events. Additive and forward-only.
--
-- ci_event_dates: every date an event states, each with a plain label ("Consultation opens",
-- "Deadline"). ci_events.event_date stays the headline date that places the event on the timeline;
-- its row here carries the label. Events stored before this migration have no rows and show their
-- single date. A correction copies the rows to the new version.
--
-- ci_event_links: a connection between two events that a person verified, for example a regulatory
-- update and a vendor webinar, whitepaper, blog post or LinkedIn post about it. Only verified links
-- are stored; suggestions are computed on read and never persisted. One row per pair; both events
-- show the link. Rows point at the version that was reviewed; reads follow later corrections.

CREATE TABLE IF NOT EXISTS `ci_event_dates` (
  `id` text PRIMARY KEY NOT NULL,
  `event_id` text NOT NULL,
  `label` text NOT NULL CHECK (length(`label`) BETWEEN 1 AND 80),
  `date` text NOT NULL CHECK (`date` GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  `date_precision` text DEFAULT 'day' NOT NULL CHECK (`date_precision` IN ('day','month')),
  `position` integer DEFAULT 0 NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`event_id`) REFERENCES `ci_events`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_event_dates_event_idx` ON `ci_event_dates` (`event_id`, `position`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_event_dates_unique_idx` ON `ci_event_dates` (`event_id`, `label`, `date`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_event_links` (
  `id` text PRIMARY KEY NOT NULL,
  `event_id` text NOT NULL,
  `linked_event_id` text NOT NULL,
  `relation` text NOT NULL CHECK (`relation` IN ('vendor_response','related')),
  `note` text,
  `verified_at` text NOT NULL,
  CHECK (`event_id` <> `linked_event_id`),
  FOREIGN KEY (`event_id`) REFERENCES `ci_events`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`linked_event_id`) REFERENCES `ci_events`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_event_links_pair_idx` ON `ci_event_links` (min(`event_id`, `linked_event_id`), max(`event_id`, `linked_event_id`));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_event_links_event_idx` ON `ci_event_links` (`event_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_event_links_linked_idx` ON `ci_event_links` (`linked_event_id`);
