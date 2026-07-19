INSERT OR IGNORE INTO projects (id, name, slug, description) VALUES
  ('project-pmm-os', 'PMM OS', 'pmm-os', 'AI-powered product marketing operating system');
--> statement-breakpoint
INSERT OR IGNORE INTO providers (id, name, slug, provider_type, website_url, status) VALUES
  ('provider-openai', 'OpenAI', 'openai', 'ai', 'https://openai.com', 'active'),
  ('provider-anthropic', 'Anthropic', 'anthropic', 'ai', 'https://anthropic.com', 'active'),
  ('provider-google', 'Google Gemini', 'google', 'ai', 'https://ai.google.dev', 'active'),
  ('provider-firecrawl', 'Firecrawl', 'firecrawl', 'tool', 'https://firecrawl.dev', 'active'),
  ('provider-vercel', 'Vercel', 'vercel', 'infrastructure', 'https://vercel.com', 'active');
--> statement-breakpoint
INSERT OR IGNORE INTO models (id, provider_id, provider_model_id, display_name, category) VALUES
  ('model-gpt-5-mini', 'provider-openai', 'gpt-5-mini', 'GPT-5 mini', 'language'),
  ('model-gpt-41-mini', 'provider-openai', 'gpt-4.1-mini', 'GPT-4.1 mini', 'language'),
  ('model-sonnet-45', 'provider-anthropic', 'claude-sonnet-4-5', 'Claude Sonnet 4.5', 'language'),
  ('model-haiku-45', 'provider-anthropic', 'claude-haiku-4-5', 'Claude Haiku 4.5', 'language'),
  ('model-gemini-flash', 'provider-google', 'gemini-2.5-flash', 'Gemini 2.5 Flash', 'language'),
  ('model-firecrawl-search', 'provider-firecrawl', 'firecrawl-search', 'Firecrawl Search', 'search');
--> statement-breakpoint
INSERT OR IGNORE INTO rate_versions (
  id, provider_id, model_id, product_name, billing_unit, currency,
  input_rate_micros, cached_input_rate_micros, output_rate_micros, reasoning_rate_micros, unit_rate_micros,
  effective_from, source_url, source_note, source_type, last_verified_at, status
) VALUES
  ('rate-openai-mini-2026-06', 'provider-openai', 'model-gpt-5-mini', 'GPT-5 mini', 'per million tokens', 'USD', 250000, 25000, 2000000, 2000000, 0, '2026-06-01', 'https://platform.openai.com/docs/pricing', 'Seeded reference; verify before production.', 'verified', '2026-07-15', 'active'),
  ('rate-openai-41-mini-2026-06', 'provider-openai', 'model-gpt-41-mini', 'GPT-4.1 mini', 'per million tokens', 'USD', 400000, 100000, 1600000, 0, 0, '2026-06-01', 'https://platform.openai.com/docs/pricing', 'Seeded reference; verify before production.', 'verified', '2026-07-15', 'active'),
  ('rate-anthropic-sonnet-2026-06', 'provider-anthropic', 'model-sonnet-45', 'Claude Sonnet 4.5', 'per million tokens', 'USD', 3000000, 300000, 15000000, 15000000, 0, '2026-06-01', 'https://docs.anthropic.com/en/docs/about-claude/pricing', 'Seeded reference; verify before production.', 'verified', '2026-07-14', 'active'),
  ('rate-anthropic-haiku-2026-06', 'provider-anthropic', 'model-haiku-45', 'Claude Haiku 4.5', 'per million tokens', 'USD', 1000000, 100000, 5000000, 0, 0, '2026-06-01', 'https://docs.anthropic.com/en/docs/about-claude/pricing', 'Seeded reference; verify before production.', 'imported', '2026-07-14', 'active'),
  ('rate-google-flash-2026-06', 'provider-google', 'model-gemini-flash', 'Gemini 2.5 Flash', 'per million tokens', 'USD', 300000, 75000, 2500000, 2500000, 0, '2026-06-01', 'https://ai.google.dev/gemini-api/docs/pricing', 'Seeded reference; verify before production.', 'manual', '2026-07-11', 'active'),
  ('rate-firecrawl-search-2026-07', 'provider-firecrawl', 'model-firecrawl-search', 'Firecrawl Search', 'per search', 'USD', 0, 0, 0, 0, 10000, '2026-07-01', 'https://firecrawl.dev/pricing', 'Manual rate based on the PMM OS plan.', 'manual', '2026-07-10', 'active');
--> statement-breakpoint
INSERT OR IGNORE INTO exchange_rates (id, base_currency, quote_currency, rate_millionths, effective_date, source, imported_at) VALUES
  ('fx-usd-sek-2026-07-16', 'USD', 'SEK', 9420000, '2026-07-16', 'Manual finance reference', '2026-07-16T08:00:00Z');
--> statement-breakpoint
INSERT OR IGNORE INTO budgets (id, project_id, period_type, amount_micros, currency, warning_thresholds_json, active_from) VALUES
  ('budget-pmm-os-2026-07', 'project-pmm-os', 'monthly', 100000000, 'USD', '[50,75,90,100]', '2026-07-01');
--> statement-breakpoint
INSERT OR IGNORE INTO subscriptions (id, provider_id, name, purpose, category, cost_classification, amount_micros, currency, billing_frequency, start_date, renewal_date, status, environment) VALUES
  ('sub-cursor', NULL, 'Cursor Business', 'Coding assistant for PMM OS development', 'Development tooling', 'development expense', 40000000, 'USD', 'monthly', '2026-06-01', '2026-08-01', 'active', 'development'),
  ('sub-vercel', 'provider-vercel', 'Vercel Pro', 'Preview and production hosting', 'Hosting', 'shared expense', 20000000, 'USD', 'monthly', '2026-06-08', '2026-08-08', 'active', 'shared');
