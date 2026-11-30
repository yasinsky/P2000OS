-- Which route reads each host that blocks our crawler (phase 1 of the blocked-site ladder).
-- A blocked host is re-probed directly once a week; in between, the remembered route is used.
CREATE TABLE IF NOT EXISTS `ci_host_routes` (
  `host` text PRIMARY KEY NOT NULL,
  `state` text DEFAULT 'ok' NOT NULL CHECK (`state` IN ('ok', 'blocked')),
  `last_route` text,
  `blocked_code` text,
  `blocked_since` text,
  `last_direct_attempt_at` text,
  `next_direct_retry_at` text,
  `tried_json` text,
  `updated_at` text NOT NULL
);
