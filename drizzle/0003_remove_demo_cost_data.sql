DELETE FROM issues
WHERE usage_event_id IN (
  SELECT id FROM usage_events
  WHERE external_event_id LIKE 'evt_pmm_%'
    AND metadata_json LIKE '%"customer_id":"internal-test-user"%'
);
--> statement-breakpoint
DELETE FROM usage_events
WHERE external_event_id LIKE 'evt_pmm_%'
  AND metadata_json LIKE '%"customer_id":"internal-test-user"%';
--> statement-breakpoint
DELETE FROM subscriptions
WHERE id IN ('sub-cursor', 'sub-vercel');
--> statement-breakpoint
DELETE FROM budgets
WHERE id = 'budget-pmm-os-2026-07';
--> statement-breakpoint
DELETE FROM exchange_rates
WHERE id = 'fx-usd-sek-2026-07-16';
--> statement-breakpoint
UPDATE rate_versions
SET source_note = 'Verified against the official OpenAI API pricing source.',
    source_type = 'verified',
    last_verified_at = '2026-07-26',
    updated_at = CURRENT_TIMESTAMP
WHERE id IN ('rate-openai-mini-2026-06', 'rate-openai-41-mini-2026-06');
--> statement-breakpoint
UPDATE rate_versions
SET source_note = 'Verified against the official Claude Platform pricing source.',
    source_type = 'verified',
    last_verified_at = '2026-07-26',
    updated_at = CURRENT_TIMESTAMP
WHERE id IN ('rate-anthropic-sonnet-2026-06', 'rate-anthropic-haiku-2026-06');
--> statement-breakpoint
UPDATE rate_versions
SET cached_input_rate_micros = 30000,
    source_note = 'Verified against the official Gemini Developer API standard pricing source.',
    source_type = 'verified',
    last_verified_at = '2026-07-26',
    updated_at = CURRENT_TIMESTAMP
WHERE id = 'rate-google-flash-2026-06';
--> statement-breakpoint
UPDATE rate_versions
SET status = 'draft',
    unit_rate_micros = NULL,
    source_note = 'Firecrawl search usage is credit-based and depends on the connected plan; configure an audited effective unit cost before activation.',
    last_verified_at = '2026-07-26',
    updated_at = CURRENT_TIMESTAMP
WHERE id = 'rate-firecrawl-search-2026-07';
