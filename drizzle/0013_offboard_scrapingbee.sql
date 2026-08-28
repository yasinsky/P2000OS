UPDATE providers
SET status = 'inactive',
    notes = 'Offboarded from PMM OS on 2026-08-17; retained only for historical Cost Lab attribution.',
    updated_at = CURRENT_TIMESTAMP
WHERE slug = 'scrapingbee';
--> statement-breakpoint
UPDATE models
SET status = 'inactive', updated_at = CURRENT_TIMESTAMP
WHERE provider_id = 'provider-scrapingbee';
--> statement-breakpoint
UPDATE rate_versions
SET status = 'expired',
    effective_to = COALESCE(effective_to, '2026-08-17T00:00:00.000Z'),
    updated_at = CURRENT_TIMESTAMP
WHERE provider_id = 'provider-scrapingbee';
--> statement-breakpoint
INSERT OR IGNORE INTO providers (
  id, name, slug, provider_type, website_url, status, notes
) VALUES (
  'provider-tavily', 'Tavily', 'tavily', 'tool',
  'https://tavily.com', 'active',
  'Search-grounded company discovery for Competitive Intelligence.'
);
--> statement-breakpoint
INSERT OR IGNORE INTO models (
  id, provider_id, provider_model_id, display_name, category
) VALUES
  ('model-tavily-search-advanced', 'provider-tavily', 'tavily-search-advanced', 'Tavily Search · Advanced', 'search'),
  ('model-firecrawl-scrape', 'provider-firecrawl', 'firecrawl-scrape', 'Firecrawl Scrape', 'web-collection');
--> statement-breakpoint
INSERT OR IGNORE INTO rate_versions (
  id, provider_id, model_id, product_name, billing_unit, currency,
  input_rate_micros, cached_input_rate_micros, output_rate_micros,
  reasoning_rate_micros, unit_rate_micros, effective_from, effective_to,
  source_url, source_note, source_type, last_verified_at, status
) VALUES
  (
    'rate-tavily-search-advanced-2026-08', 'provider-tavily',
    'model-tavily-search-advanced', 'Tavily Search · Advanced',
    'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL,
    'https://docs.tavily.com/documentation/api-credits',
    'Usage credits are tracked; monetary valuation is intentionally disabled for now.',
    'manual', '2026-08-17', 'active'
  ),
  (
    'rate-firecrawl-scrape-2026-08', 'provider-firecrawl',
    'model-firecrawl-scrape', 'Firecrawl Scrape',
    'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL,
    'https://docs.firecrawl.dev/features/scrape',
    'Usage credits are tracked; monetary valuation is intentionally disabled for now.',
    'manual', '2026-08-17', 'active'
  );
