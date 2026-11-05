-- Multi-user: who may use the app and which workspace (database) each person works in.
-- Read from the admin database only. An empty table keeps the single-user behaviour.
CREATE TABLE IF NOT EXISTS `app_users` (
  `email` text PRIMARY KEY NOT NULL,
  `role` text NOT NULL DEFAULT 'member',
  `workspace_id` text NOT NULL DEFAULT 'admin',
  `display_name` text,
  `created_at` text NOT NULL,
  `disabled_at` text
);
