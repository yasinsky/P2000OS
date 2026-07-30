UPDATE rate_versions
SET
  unit_rate_micros = 0,
  effective_from = '2026-07-30',
  effective_to = '2026-08-14T06:02:01.805565Z',
  source_url = 'https://www.scrapingbee.com/faq/',
  source_note = 'Connected account usage endpoint reported the 1,000-credit free trial. USD cost is $0 per credit through the reported renewal date; verify the next plan before extending this rate.',
  source_type = 'verified',
  last_verified_at = '2026-07-30',
  status = 'active'
WHERE id = 'rate-scrapingbee-html-render-2026-07';
--> statement-breakpoint
UPDATE usage_events
SET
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
  rate_version_id = 'rate-scrapingbee-html-render-2026-07',
  calculation_status = 'estimated'
WHERE calculation_status = 'unresolved'
  AND provider_id = 'provider-scrapingbee'
  AND model_id = 'model-scrapingbee-html-render'
  AND timestamp >= '2026-07-30'
  AND timestamp < '2026-08-14T06:02:01.805565Z';
--> statement-breakpoint
UPDATE issues
SET
  status = 'resolved',
  resolved_at = CURRENT_TIMESTAMP
WHERE status = 'open'
  AND type = 'missing rate'
  AND usage_event_id IN (
    SELECT id
    FROM usage_events
    WHERE rate_version_id = 'rate-scrapingbee-html-render-2026-07'
      AND calculation_status = 'estimated'
  );
