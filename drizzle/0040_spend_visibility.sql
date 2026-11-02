-- Phase 5: small settings that have no table of their own (credit plans, order of use for
-- economy tasks), plus the Cost Lab references that let capture and the free model be recorded.
CREATE TABLE IF NOT EXISTS `workspace_settings` (
  `key` text PRIMARY KEY NOT NULL,
  `value_json` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO providers (id, name, slug, provider_type, website_url, status, notes) VALUES
  ('provider-browserless', 'Browserless', 'browserless', 'tool', 'https://www.browserless.io', 'active',
    'Page capture for documentation discovery. Its usage was not recorded before this migration.');
--> statement-breakpoint
INSERT OR IGNORE INTO models (id, provider_id, provider_model_id, display_name, category) VALUES
  ('model-firecrawl-page', 'provider-firecrawl', 'firecrawl-page', 'Firecrawl Page Capture', 'web-collection'),
  ('model-firecrawl-map', 'provider-firecrawl', 'firecrawl-map', 'Firecrawl Site Map', 'web-collection'),
  ('model-browserless-page', 'provider-browserless', 'browserless-page', 'Browserless Page Capture', 'web-collection'),
  ('model-browserless-map', 'provider-browserless', 'browserless-map', 'Browserless Site Map', 'web-collection'),
  ('model-gemini-flash-lite-free', 'provider-google', 'gemini-3.1-flash-lite', 'Gemini 3.1 Flash-Lite (free tier)', 'language');
--> statement-breakpoint
INSERT OR IGNORE INTO rate_versions (
  id, provider_id, model_id, product_name, billing_unit, currency,
  input_rate_micros, cached_input_rate_micros, output_rate_micros,
  reasoning_rate_micros, unit_rate_micros, effective_from, effective_to,
  source_url, source_note, source_type, last_verified_at, status
) VALUES
  ('rate-firecrawl-page-2026-11', 'provider-firecrawl', 'model-firecrawl-page', 'Firecrawl Page Capture',
    'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL, 'https://docs.firecrawl.dev/billing',
    'Credits are valued at the plan price entered in Settings; $0 until one is entered.', 'manual', '2026-11-02', 'active'),
  ('rate-firecrawl-map-2026-11', 'provider-firecrawl', 'model-firecrawl-map', 'Firecrawl Site Map',
    'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL, 'https://docs.firecrawl.dev/billing',
    'Credits are valued at the plan price entered in Settings; $0 until one is entered.', 'manual', '2026-11-02', 'active'),
  ('rate-browserless-page-2026-11', 'provider-browserless', 'model-browserless-page', 'Browserless Page Capture',
    'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL, 'https://docs.browserless.io/overview/unit-consumption',
    'Units are valued at the plan price entered in Settings; $0 until one is entered.', 'manual', '2026-11-02', 'active'),
  ('rate-browserless-map-2026-11', 'provider-browserless', 'model-browserless-map', 'Browserless Site Map',
    'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL, 'https://docs.browserless.io/overview/unit-consumption',
    'Units are valued at the plan price entered in Settings; $0 until one is entered.', 'manual', '2026-11-02', 'active'),
  ('rate-gemini-flash-lite-free-2026-11', 'provider-google', 'model-gemini-flash-lite-free', 'Gemini 3.1 Flash-Lite (free tier)',
    'per million tokens', 'USD', 0, 0, 0, 0, 0, '2026-11-02', NULL, 'https://ai.google.dev/gemini-api/docs/pricing',
    'Free tier: no charge, and Google may use inputs to improve its products. Public evidence only.', 'manual', '2026-11-02', 'active');
