-- Which key paid for each call: the shared (pooled) one or the workspace's own. Only pooled
-- spend counts against a monthly cap. Rows before this migration were all paid from shared keys.
ALTER TABLE `usage_events` ADD COLUMN `key_source` text NOT NULL DEFAULT 'pooled';
--> statement-breakpoint
-- The most a member may spend per month through the shared keys. Set by the admin.
ALTER TABLE `app_users` ADD COLUMN `pooled_cap_usd` real NOT NULL DEFAULT 5;
