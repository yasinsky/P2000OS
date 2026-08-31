ALTER TABLE `issues` ADD COLUMN `fingerprint` text;
--> statement-breakpoint
ALTER TABLE `issues` ADD COLUMN `occurrence_count` integer NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `issue_usage_events` (
  `issue_id` text NOT NULL,
  `usage_event_id` text NOT NULL,
  `linked_at` text NOT NULL,
  FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE no action,
  FOREIGN KEY (`usage_event_id`) REFERENCES `usage_events`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `issue_usage_events_unique_idx`
  ON `issue_usage_events` (`issue_id`, `usage_event_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `issue_usage_events_issue_idx`
  ON `issue_usage_events` (`issue_id`, `linked_at`);
--> statement-breakpoint
UPDATE issues
SET fingerprint = lower(trim(type)) || '|' || COALESCE(provider_id, '') || '|' || COALESCE(
  (SELECT u.model_name FROM usage_events u WHERE u.id = issues.usage_event_id),
  workflow,
  ''
)
WHERE fingerprint IS NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO issue_usage_events (issue_id, usage_event_id, linked_at)
SELECT id, usage_event_id, detected_at
FROM issues
WHERE usage_event_id IS NOT NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO issue_usage_events (issue_id, usage_event_id, linked_at)
SELECT
  (
    SELECT canonical.id
    FROM issues canonical
    WHERE canonical.status = 'open'
      AND canonical.fingerprint = duplicate.fingerprint
    ORDER BY canonical.detected_at DESC, canonical.id DESC
    LIMIT 1
  ),
  duplicate.usage_event_id,
  duplicate.detected_at
FROM issues duplicate
WHERE duplicate.status = 'open'
  AND duplicate.fingerprint IS NOT NULL
  AND duplicate.usage_event_id IS NOT NULL;
--> statement-breakpoint
UPDATE issues AS canonical
SET occurrence_count = (
  SELECT SUM(duplicate.occurrence_count)
  FROM issues duplicate
  WHERE duplicate.status = 'open'
    AND duplicate.fingerprint = canonical.fingerprint
)
WHERE canonical.status = 'open'
  AND canonical.fingerprint IS NOT NULL
  AND canonical.id = (
    SELECT latest.id
    FROM issues latest
    WHERE latest.status = 'open'
      AND latest.fingerprint = canonical.fingerprint
    ORDER BY latest.detected_at DESC, latest.id DESC
    LIMIT 1
  );
--> statement-breakpoint
UPDATE issues AS duplicate
SET status = 'ignored',
    resolved_at = CURRENT_TIMESTAMP
WHERE duplicate.status = 'open'
  AND duplicate.fingerprint IS NOT NULL
  AND duplicate.id <> (
    SELECT canonical.id
    FROM issues canonical
    WHERE canonical.status = 'open'
      AND canonical.fingerprint = duplicate.fingerprint
    ORDER BY canonical.detected_at DESC, canonical.id DESC
    LIMIT 1
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `issues_status_fingerprint_idx`
  ON `issues` (`status`, `fingerprint`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `issues_open_fingerprint_unique_idx`
  ON `issues` (`fingerprint`)
  WHERE `status` = 'open' AND `fingerprint` IS NOT NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO models (
  id, provider_id, provider_model_id, display_name, category
) VALUES (
  'model-tavily-search-basic', 'provider-tavily', 'tavily-search-basic',
  'Tavily Search · Basic', 'search'
);
--> statement-breakpoint
INSERT OR IGNORE INTO rate_versions (
  id, provider_id, model_id, product_name, billing_unit, currency,
  input_rate_micros, cached_input_rate_micros, output_rate_micros,
  reasoning_rate_micros, unit_rate_micros, effective_from, effective_to,
  source_url, source_note, source_type, last_verified_at, status
) VALUES (
  'rate-tavily-search-basic-2026-08', 'provider-tavily',
  'model-tavily-search-basic', 'Tavily Search · Basic',
  'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL,
  'https://docs.tavily.com/documentation/api-credits',
  'Free-tier placeholder rate. Usage credits are tracked; monetary valuation is intentionally disabled for now.',
  'manual', '2026-08-17', 'active'
);
--> statement-breakpoint
UPDATE rate_versions
SET source_note = 'Free-tier placeholder rate. Usage credits are tracked; monetary valuation is intentionally disabled for now.',
    updated_at = CURRENT_TIMESTAMP
WHERE id IN (
  'rate-tavily-search-advanced-2026-08',
  'rate-firecrawl-scrape-2026-08'
);
--> statement-breakpoint
UPDATE usage_events
SET model_id = 'model-tavily-search-basic',
    estimated_cost_usd_micros = 0,
    estimated_cost_sek_micros = CASE
      WHEN EXISTS (
        SELECT 1
        FROM exchange_rates fx
        WHERE fx.base_currency = 'USD'
          AND fx.quote_currency = 'SEK'
          AND fx.effective_date <= substr(usage_events.timestamp, 1, 10)
      ) THEN 0
      ELSE NULL
    END,
    rate_version_id = 'rate-tavily-search-basic-2026-08',
    calculation_status = 'estimated',
    error_code = CASE WHEN error_code = 'MISSING_RATE' THEN NULL ELSE error_code END,
    error_message = CASE
      WHEN error_message = 'No effective rate was found for the historical router attempt' THEN NULL
      ELSE error_message
    END
WHERE calculation_status = 'unresolved'
  AND provider_id = 'provider-tavily'
  AND model_name = 'tavily-search-basic'
  AND timestamp >= '2026-08-17';
--> statement-breakpoint
UPDATE issues
SET status = 'resolved',
    resolved_at = CURRENT_TIMESTAMP
WHERE status = 'open'
  AND type = 'missing rate'
  AND provider_id = 'provider-tavily'
  AND fingerprint = 'missing rate|provider-tavily|tavily-search-basic'
  AND NOT EXISTS (
    SELECT 1
    FROM issue_usage_events linked
    JOIN usage_events u ON u.id = linked.usage_event_id
    WHERE linked.issue_id = issues.id
      AND u.calculation_status = 'unresolved'
  );
