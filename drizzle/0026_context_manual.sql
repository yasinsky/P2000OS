-- Context view, manual parts. Everything here is a person's own view: nothing is scored or placed by AI.
-- Positioning map: where the user places each company on two axes, 0-100 (x = left to right, y = bottom to top).
CREATE TABLE IF NOT EXISTS `ci_positioning_placements` (
  `company_id` text PRIMARY KEY NOT NULL,
  `x` integer NOT NULL CHECK (`x` BETWEEN 0 AND 100),
  `y` integer NOT NULL CHECK (`y` BETWEEN 0 AND 100),
  `updated_at` text NOT NULL,
  FOREIGN KEY (`company_id`) REFERENCES `ci_companies`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
-- One row (id = 1): the user's axis labels. Missing row means the default labels.
CREATE TABLE IF NOT EXISTS `ci_positioning_axes` (
  `id` integer PRIMARY KEY NOT NULL CHECK (`id` = 1),
  `x_label` text NOT NULL,
  `y_label` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
-- Thinking points the user adds by hand, shown beside the ranked insights.
CREATE TABLE IF NOT EXISTS `ci_thinking_points` (
  `id` text PRIMARY KEY NOT NULL,
  `title` text NOT NULL,
  `body` text NOT NULL DEFAULT '',
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
