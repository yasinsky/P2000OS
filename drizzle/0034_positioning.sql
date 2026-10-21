-- Positioning axes from signals (framework D3). Axis definitions: seeded defaults plus topic
-- axes a person picked from the suggestions. Price is deliberately not an axis.
CREATE TABLE IF NOT EXISTS `ci_positioning_axis_defs` (
  `slug` text PRIMARY KEY NOT NULL,
  `label` text NOT NULL,
  `low_label` text NOT NULL,
  `high_label` text NOT NULL,
  `rubric` text NOT NULL,
  `kind` text NOT NULL CHECK (`kind` IN ('default','candidate')),
  `optional` integer NOT NULL DEFAULT 0 CHECK (`optional` IN (0,1)),
  `rubric_version` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO `ci_positioning_axis_defs` (`slug`, `label`, `low_label`, `high_label`, `rubric`, `kind`, `optional`, `rubric_version`, `created_at`) VALUES
  ('breadth_of_offering', 'Breadth of offering', 'Point solution', 'Platform or suite',
   '0 = one use case or one product; 25 = one product with a few add-ons; 50 = several related modules sold together; 75 = a multi-product suite covering most of a workflow; 100 = a platform that spans many workflows and supports third-party extensions.',
   'default', 0, 'positioning-rubric-1.0.0', '2026-10-21T00:00:00.000Z'),
  ('target_buyer_weight', 'Target buyer weight', 'SMB / self-serve', 'Enterprise / sales-led',
   '0 = individuals or very small teams who sign up and pay online; 25 = small businesses, self-serve with light sales help; 50 = mid-market, mixed self-serve and sales; 75 = large organisations, sales-led with security and procurement content; 100 = global enterprise or public sector, custom contracts and dedicated account teams.',
   'default', 0, 'positioning-rubric-1.0.0', '2026-10-21T00:00:00.000Z'),
  ('delivery_model', 'Delivery model', 'Self-serve product', 'Service-wrapped',
   '0 = the customer configures and runs it alone; 25 = product with optional paid onboarding; 50 = product plus standard managed services; 75 = delivery depends on consultants or implementation partners; 100 = mainly a service, with software as the delivery tool.',
   'default', 1, 'positioning-rubric-1.0.0', '2026-10-21T00:00:00.000Z');
--> statement-breakpoint
-- Which axes the map currently uses; null keeps the person's free-text labels.
ALTER TABLE `ci_positioning_axes` ADD COLUMN `x_axis_slug` text;
--> statement-breakpoint
ALTER TABLE `ci_positioning_axes` ADD COLUMN `y_axis_slug` text;
--> statement-breakpoint
-- Suggested positions, one row per company and axis. Never written to placements until a
-- person accepts; an adjusted suggestion keeps its original score and reason.
CREATE TABLE IF NOT EXISTS `ci_positioning_proposals` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `axis_slug` text NOT NULL,
  `score` integer NOT NULL CHECK (`score` BETWEEN 0 AND 100),
  `confidence` integer NOT NULL DEFAULT 0 CHECK (`confidence` BETWEEN 0 AND 100),
  `rationale` text NOT NULL,
  `signal_ids_json` text NOT NULL,
  `fingerprint` text NOT NULL,
  `state` text NOT NULL DEFAULT 'proposed' CHECK (`state` IN ('proposed','accepted','adjusted','rejected')),
  `rejection_reason` text,
  `operation_id` text,
  `task_id` text,
  `provider_id` text,
  `model_id` text,
  `schema_version` text NOT NULL,
  `policy_version` text NOT NULL,
  `rubric_version` text NOT NULL,
  `created_at` text NOT NULL,
  `reviewed_at` text,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`axis_slug`) REFERENCES `ci_positioning_axis_defs`(`slug`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`operation_id`) REFERENCES `ci_operations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_positioning_proposals_company_idx` ON `ci_positioning_proposals` (`company_id`,`axis_slug`,`state`,`created_at`);
