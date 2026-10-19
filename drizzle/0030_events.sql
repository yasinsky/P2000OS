-- Context evolution timeline (docs/market-dossier-implementation-plan.md, section 3; PRD B).
-- Additive and forward-only. ci_evidence stays untouched: events cite it by id and
-- store the exact excerpt they rely on.

-- Events are first-class rows (framework D9). They are append-only: a correction is
-- a new row whose supersedes_id points at the row it replaces, and a superseded row
-- stays in history. Review states follow plan section 2.4. Month-precision events
-- store the first day of the month and date_precision = 'month'.
CREATE TABLE IF NOT EXISTS `ci_events` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `event_date` text NOT NULL CHECK (`event_date` GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  `date_precision` text DEFAULT 'day' NOT NULL CHECK (`date_precision` IN ('day','month')),
  `event_type` text NOT NULL CHECK (`event_type` IN (
    'release','feature_announcement','partnership','m_and_a','funding',
    'event_appearance','leadership_change','pricing_change',
    'regulation_published','regulation_effective','market_event','other'
  )),
  `appearance_role` text CHECK (`appearance_role` IS NULL OR `appearance_role` IN ('sponsor','keynote','attendee')),
  `description` text NOT NULL CHECK (length(`description`) BETWEEN 1 AND 140),
  `context` text,
  `state` text DEFAULT 'proposed' NOT NULL CHECK (`state` IN ('proposed','accepted','rejected')),
  `origin` text NOT NULL CHECK (`origin` IN ('extracted','manual')),
  `manual_note` text,
  `source_url` text,
  `confidence` integer CHECK (`confidence` IS NULL OR `confidence` BETWEEN 0 AND 100),
  `rationale` text,
  `supersedes_id` text,
  `operation_id` text,
  `task_id` text,
  `schema_version` text,
  `rejection_reason` text,
  `created_at` text NOT NULL,
  `reviewed_at` text,
  -- No event exists without provenance: a manual event carries the person's note.
  CHECK (`origin` = 'extracted' OR length(trim(coalesce(`manual_note`, ''))) > 0),
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`supersedes_id`) REFERENCES `ci_events`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_events_company_date_idx` ON `ci_events` (`company_id`,`event_date`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_events_state_idx` ON `ci_events` (`state`,`event_date`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_events_operation_idx` ON `ci_events` (`operation_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_events_supersedes_idx` ON `ci_events` (`supersedes_id`);
--> statement-breakpoint

-- Evidence citations: the exact excerpt, validated against normalized evidence before insert.
CREATE TABLE IF NOT EXISTS `ci_event_evidence` (
  `event_id` text NOT NULL,
  `evidence_id` text NOT NULL,
  `excerpt` text NOT NULL CHECK (length(`excerpt`) > 0),
  `evidence_span_id` text,
  `created_at` text NOT NULL,
  PRIMARY KEY (`event_id`, `evidence_id`),
  FOREIGN KEY (`event_id`) REFERENCES `ci_events`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_event_evidence_evidence_idx` ON `ci_event_evidence` (`evidence_id`);
--> statement-breakpoint

-- Trends: generated, cited summary statements about an entity's trajectory.
-- company_id is NULL for a market-level trend. Each trend cites at least two events
-- or signals (enforced in trend-synthesis.ts before insert).
CREATE TABLE IF NOT EXISTS `ci_trends` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text,
  `statement` text NOT NULL CHECK (length(`statement`) BETWEEN 1 AND 400),
  `confidence` integer NOT NULL CHECK (`confidence` BETWEEN 0 AND 100),
  `state` text DEFAULT 'proposed' NOT NULL CHECK (`state` IN ('proposed','accepted','rejected')),
  `policy_version` text NOT NULL,
  `operation_id` text,
  `task_id` text,
  `rejection_reason` text,
  `created_at` text NOT NULL,
  `reviewed_at` text,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_trends_company_idx` ON `ci_trends` (`company_id`,`state`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ci_trend_citations` (
  `trend_id` text NOT NULL,
  `event_id` text,
  `signal_id` text,
  CHECK ((`event_id` IS NULL) <> (`signal_id` IS NULL)),
  FOREIGN KEY (`trend_id`) REFERENCES `ci_trends`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`event_id`) REFERENCES `ci_events`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ci_trend_citations_unique_idx` ON `ci_trend_citations` (`trend_id`, coalesce(`event_id`, ''), coalesce(`signal_id`, ''));
