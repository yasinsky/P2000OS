ALTER TABLE `usage_events` ADD COLUMN `credit_count` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO providers (
  id, name, slug, provider_type, website_url, status, notes
) VALUES (
  'provider-scrapingbee', 'ScrapingBee', 'scrapingbee', 'tool',
  'https://www.scrapingbee.com', 'active',
  'Primary public-page transport for Competitive Intelligence collection; not an AI Reasoning Router candidate.'
);
--> statement-breakpoint
INSERT OR IGNORE INTO models (
  id, provider_id, provider_model_id, display_name, category
) VALUES (
  'model-scrapingbee-html-render', 'provider-scrapingbee',
  'html-api-render-js', 'HTML API · JavaScript rendering', 'web-collection'
);
--> statement-breakpoint
INSERT OR IGNORE INTO rate_versions (
  id, provider_id, model_id, product_name, billing_unit, currency,
  input_rate_micros, cached_input_rate_micros, output_rate_micros,
  reasoning_rate_micros, unit_rate_micros, effective_from, effective_to,
  source_url, source_note, source_type, last_verified_at, status
) VALUES (
  'rate-scrapingbee-html-render-2026-07', 'provider-scrapingbee',
  'model-scrapingbee-html-render', 'HTML API · JavaScript rendering',
  'per credit', 'USD', 0, 0, 0, 0, 0, '2026-07-30',
  '2026-08-14T06:02:01.805565Z', 'https://www.scrapingbee.com/faq/',
  'Connected account usage endpoint reported the 1,000-credit free trial. USD cost is $0 per credit through the reported renewal date; verify the next plan before extending this rate.',
  'verified', '2026-07-30', 'active'
);
