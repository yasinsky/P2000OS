INSERT OR IGNORE INTO projects (id, name, slug, description) VALUES
  ('project-pmm-os', 'PMM OS', 'pmm-os', 'AI-powered product marketing operating system');

INSERT OR IGNORE INTO providers (id, name, slug, provider_type, website_url, status) VALUES
  ('provider-openai', 'OpenAI', 'openai', 'ai', 'https://openai.com', 'active'),
  ('provider-anthropic', 'Anthropic', 'anthropic', 'ai', 'https://anthropic.com', 'active'),
  ('provider-google', 'Google Gemini', 'google', 'ai', 'https://ai.google.dev', 'active'),
  ('provider-firecrawl', 'Firecrawl', 'firecrawl', 'tool', 'https://firecrawl.dev', 'active'),
  ('provider-tavily', 'Tavily', 'tavily', 'tool', 'https://tavily.com', 'active'),
  ('provider-link-resolution', 'Link destination resolution', 'link-resolution', 'infrastructure', NULL, 'active'),
  ('provider-vercel', 'Vercel', 'vercel', 'infrastructure', 'https://vercel.com', 'active');

INSERT OR IGNORE INTO models (id, provider_id, provider_model_id, display_name, category) VALUES
  ('model-gpt-5-mini', 'provider-openai', 'gpt-5-mini', 'GPT-5 mini', 'language'),
  ('model-gpt-41-mini', 'provider-openai', 'gpt-4.1-mini', 'GPT-4.1 mini', 'language'),
  ('model-sonnet-45', 'provider-anthropic', 'claude-sonnet-4-5', 'Claude Sonnet 4.5', 'language'),
  ('model-haiku-45', 'provider-anthropic', 'claude-haiku-4-5', 'Claude Haiku 4.5', 'language'),
  ('model-gemini-flash', 'provider-google', 'gemini-2.5-flash', 'Gemini 2.5 Flash', 'language'),
  ('model-firecrawl-search', 'provider-firecrawl', 'firecrawl-search', 'Firecrawl Search', 'search'),
  ('model-firecrawl-scrape', 'provider-firecrawl', 'firecrawl-scrape', 'Firecrawl Scrape', 'web-collection'),
  ('model-tavily-search-basic', 'provider-tavily', 'tavily-search-basic', 'Tavily Search · Basic', 'search'),
  ('model-tavily-search-advanced', 'provider-tavily', 'tavily-search-advanced', 'Tavily Search · Advanced', 'search'),
  ('model-link-resolution-redirect', 'provider-link-resolution', 'redirect-resolve', 'Redirect resolution', 'web-collection');

INSERT OR IGNORE INTO rate_versions (
  id, provider_id, model_id, product_name, billing_unit, currency,
  input_rate_micros, cached_input_rate_micros, output_rate_micros, reasoning_rate_micros, unit_rate_micros,
  effective_from, effective_to, source_url, source_note, source_type, last_verified_at, status
) VALUES
  ('rate-openai-mini-2026-06', 'provider-openai', 'model-gpt-5-mini', 'GPT-5 mini', 'per million tokens', 'USD', 250000, 25000, 2000000, 2000000, 0, '2026-06-01', NULL, 'https://platform.openai.com/docs/pricing', 'Verified against the official OpenAI API pricing source.', 'verified', '2026-07-26', 'active'),
  ('rate-openai-41-mini-2026-06', 'provider-openai', 'model-gpt-41-mini', 'GPT-4.1 mini', 'per million tokens', 'USD', 400000, 100000, 1600000, 0, 0, '2026-06-01', NULL, 'https://platform.openai.com/docs/pricing', 'Verified against the official OpenAI API pricing source.', 'verified', '2026-07-26', 'active'),
  ('rate-anthropic-sonnet-2026-06', 'provider-anthropic', 'model-sonnet-45', 'Claude Sonnet 4.5', 'per million tokens', 'USD', 3000000, 300000, 15000000, 15000000, 0, '2026-06-01', NULL, 'https://docs.anthropic.com/en/docs/about-claude/pricing', 'Verified against the official Claude Platform pricing source.', 'verified', '2026-07-26', 'active'),
  ('rate-anthropic-haiku-2026-06', 'provider-anthropic', 'model-haiku-45', 'Claude Haiku 4.5', 'per million tokens', 'USD', 1000000, 100000, 5000000, 0, 0, '2026-06-01', NULL, 'https://docs.anthropic.com/en/docs/about-claude/pricing', 'Verified against the official Claude Platform pricing source.', 'verified', '2026-07-26', 'active'),
  ('rate-google-flash-2026-06', 'provider-google', 'model-gemini-flash', 'Gemini 2.5 Flash', 'per million tokens', 'USD', 300000, 30000, 2500000, 2500000, 0, '2026-06-01', NULL, 'https://ai.google.dev/gemini-api/docs/pricing', 'Verified against the official Gemini Developer API standard pricing source.', 'verified', '2026-07-26', 'active'),
  ('rate-firecrawl-search-2026-07', 'provider-firecrawl', 'model-firecrawl-search', 'Firecrawl Search', 'per search', 'USD', 0, 0, 0, 0, NULL, '2026-07-01', NULL, 'https://firecrawl.dev/pricing', 'Credit-based pricing depends on the connected plan; configure an audited unit cost before activation.', 'manual', '2026-07-26', 'draft'),
  ('rate-firecrawl-scrape-2026-08', 'provider-firecrawl', 'model-firecrawl-scrape', 'Firecrawl Scrape', 'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL, 'https://docs.firecrawl.dev/features/scrape', 'Free-tier placeholder rate. Usage credits are tracked; monetary valuation is intentionally disabled for now.', 'manual', '2026-08-17', 'active'),
  ('rate-tavily-search-basic-2026-08', 'provider-tavily', 'model-tavily-search-basic', 'Tavily Search · Basic', 'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL, 'https://docs.tavily.com/documentation/api-credits', 'Free-tier placeholder rate. Usage credits are tracked; monetary valuation is intentionally disabled for now.', 'manual', '2026-08-17', 'active'),
  ('rate-tavily-search-advanced-2026-08', 'provider-tavily', 'model-tavily-search-advanced', 'Tavily Search · Advanced', 'per credit', 'USD', 0, 0, 0, 0, 0, '2026-08-17', NULL, 'https://docs.tavily.com/documentation/api-credits', 'Free-tier placeholder rate. Usage credits are tracked; monetary valuation is intentionally disabled for now.', 'manual', '2026-08-17', 'active'),
  ('rate-link-resolution-2026-09', 'provider-link-resolution', 'model-link-resolution-redirect', 'Redirect resolution', 'per page', 'USD', 0, 0, 0, 0, 0, '2026-09-18', NULL, NULL, 'First-party bounded outbound fetch; no third-party usage charge.', 'manual', '2026-09-19', 'active');
