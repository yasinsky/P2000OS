INSERT OR IGNORE INTO providers (
  id, name, slug, provider_type, website_url, status, notes
) VALUES (
  'provider-link-resolution', 'Link destination resolution', 'link-resolution',
  'infrastructure', NULL, 'active',
  'Bounded first-party redirect resolution for Email Intake link evidence.'
);
--> statement-breakpoint
INSERT OR IGNORE INTO models (
  id, provider_id, provider_model_id, display_name, category
) VALUES (
  'model-link-resolution-redirect', 'provider-link-resolution',
  'redirect-resolve', 'Redirect resolution', 'web-collection'
);
--> statement-breakpoint
INSERT OR IGNORE INTO rate_versions (
  id, provider_id, model_id, product_name, billing_unit, currency,
  input_rate_micros, cached_input_rate_micros, output_rate_micros,
  reasoning_rate_micros, unit_rate_micros, effective_from, effective_to,
  source_url, source_note, source_type, last_verified_at, status
) VALUES (
  'rate-link-resolution-2026-09', 'provider-link-resolution',
  'model-link-resolution-redirect', 'Redirect resolution',
  'per page', 'USD', 0, 0, 0, 0, 0, '2026-09-18', NULL, NULL,
  'First-party bounded outbound fetch; no third-party usage charge.',
  'manual', '2026-09-19', 'active'
);
