ALTER TABLE `usage_events` ADD COLUMN `provider_reported_cost_usd_micros` integer;
--> statement-breakpoint
ALTER TABLE `usage_events` ADD COLUMN `provider_reported_cost_sek_micros` integer;
--> statement-breakpoint
INSERT INTO usage_events (
  id, external_event_id, timestamp, received_at, project_id, module, workflow,
  task, provider_id, model_id, model_name, environment, input_tokens,
  cached_input_tokens, output_tokens, reasoning_tokens, image_units, audio_units,
  tool_calls, page_count, search_count, browser_minutes, latency_ms, retry_count,
  status, request_id, trace_id, prompt_version, estimated_cost_usd_micros,
  estimated_cost_sek_micros, provider_reported_cost_usd_micros,
  provider_reported_cost_sek_micros, confirmed_cost_usd_micros,
  confirmed_cost_sek_micros, rate_version_id, calculation_status, error_code,
  error_message, metadata_json, raw_usage_json, created_at
)
SELECT
  lower(hex(randomblob(16))),
  a.task_id || ':' || a.attempt_number || ':' || a.attempt_type,
  a.completed_at,
  CURRENT_TIMESTAMP,
  p.id,
  r.module_id,
  r.workflow_id,
  r.task_kind,
  pr.id,
  m.id,
  a.model_id,
  'production',
  COALESCE(a.input_tokens, 0),
  COALESCE(a.cached_input_tokens, 0),
  COALESCE(a.output_tokens, 0),
  0, 0, 0, 0, 0, 0, 0,
  a.latency_ms,
  MAX(0, a.attempt_number - 1),
  CASE
    WHEN a.provider_result_status = 'success' AND a.validation_passed = 1
      THEN 'success'
    WHEN a.provider_result_status = 'success'
      THEN 'partial'
    ELSE 'failed'
  END,
  a.provider_request_id,
  a.task_id,
  r.policy_version,
  COALESCE(
    a.estimated_cost_usd_micros,
    CASE WHEN rv.id IS NULL THEN NULL ELSE ROUND(
      (
        COALESCE(a.input_tokens, 0) * COALESCE(rv.input_rate_micros, 0) +
        COALESCE(a.cached_input_tokens, 0) * COALESCE(rv.cached_input_rate_micros, 0) +
        COALESCE(a.output_tokens, 0) * COALESCE(rv.output_rate_micros, 0)
      ) / 1000000.0
    ) END
  ),
  CASE WHEN fx.rate_millionths IS NULL THEN NULL ELSE ROUND(
    COALESCE(
      a.estimated_cost_usd_micros,
      CASE WHEN rv.id IS NULL THEN NULL ELSE (
        COALESCE(a.input_tokens, 0) * COALESCE(rv.input_rate_micros, 0) +
        COALESCE(a.cached_input_tokens, 0) * COALESCE(rv.cached_input_rate_micros, 0) +
        COALESCE(a.output_tokens, 0) * COALESCE(rv.output_rate_micros, 0)
      ) / 1000000.0 END
    ) * fx.rate_millionths / 1000000.0
  ) END,
  a.reported_cost_usd_micros,
  CASE WHEN a.reported_cost_usd_micros IS NULL OR fx.rate_millionths IS NULL
    THEN NULL
    ELSE ROUND(a.reported_cost_usd_micros * fx.rate_millionths / 1000000.0)
  END,
  NULL,
  NULL,
  rv.id,
  CASE
    WHEN rv.id IS NULL OR COALESCE(
      a.estimated_cost_usd_micros,
      (
        COALESCE(a.input_tokens, 0) * COALESCE(rv.input_rate_micros, 0) +
        COALESCE(a.cached_input_tokens, 0) * COALESCE(rv.cached_input_rate_micros, 0) +
        COALESCE(a.output_tokens, 0) * COALESCE(rv.output_rate_micros, 0)
      ) / 1000000.0
    ) IS NULL THEN 'unresolved'
    ELSE 'estimated'
  END,
  CASE
    WHEN a.provider_result_status <> 'success' THEN 'PROVIDER_OPERATION_FAILED'
    WHEN rv.id IS NULL THEN 'MISSING_RATE'
    ELSE NULL
  END,
  CASE
    WHEN a.provider_result_status <> 'success' THEN COALESCE(a.safe_error_message, 'Provider operation failed')
    WHEN rv.id IS NULL THEN 'No effective rate was found for the historical router attempt'
    ELSE NULL
  END,
  json_object(
    'task_id', a.task_id,
    'module_id', r.module_id,
    'workflow_id', r.workflow_id,
    'task_kind', r.task_kind,
    'quality_tier', r.quality_tier,
    'attempt_number', a.attempt_number,
    'attempt_type', a.attempt_type,
    'routing_policy_version', r.policy_version,
    'routing_reason_code', a.routing_reason,
    'validation_outcome', CASE WHEN a.validation_passed = 1 THEN 'passed' ELSE 'failed' END,
    'provider_error_code', a.provider_error_code,
    'response_category', a.response_category,
    'validation_category', a.validation_category,
    'failure_category', a.failure_category,
    'retry_reason', a.retry_reason,
    'reconciled_from', 'ai_task_attempts'
  ),
  '{}',
  CURRENT_TIMESTAMP
FROM ai_task_attempts a
JOIN ai_task_runs r ON r.task_id = a.task_id
JOIN projects p ON p.slug = r.project_id
JOIN providers pr ON pr.slug = a.provider_id
LEFT JOIN models m
  ON m.id = COALESCE(
    (
      SELECT candidate.id
      FROM models candidate
      WHERE candidate.provider_id = pr.id
        AND candidate.provider_model_id = a.model_id
      LIMIT 1
    ),
    (
      SELECT candidate.id
      FROM models candidate
      WHERE candidate.provider_id = pr.id
        AND a.model_id LIKE candidate.provider_model_id || '-%'
      ORDER BY length(candidate.provider_model_id) DESC
      LIMIT 1
    )
  )
LEFT JOIN rate_versions rv ON rv.id = (
  SELECT candidate.id
  FROM rate_versions candidate
  WHERE candidate.provider_id = pr.id
    AND candidate.model_id = m.id
    AND candidate.status = 'active'
    AND candidate.effective_from <= a.completed_at
    AND (candidate.effective_to IS NULL OR candidate.effective_to > a.completed_at)
  ORDER BY candidate.effective_from DESC
  LIMIT 1
)
LEFT JOIN exchange_rates fx ON fx.id = (
  SELECT candidate.id
  FROM exchange_rates candidate
  WHERE candidate.base_currency = 'USD'
    AND candidate.quote_currency = 'SEK'
    AND candidate.effective_date <= substr(a.completed_at, 1, 10)
  ORDER BY candidate.effective_date DESC
  LIMIT 1
)
WHERE NOT EXISTS (
  SELECT 1 FROM usage_events u
  WHERE u.external_event_id =
    a.task_id || ':' || a.attempt_number || ':' || a.attempt_type
);
--> statement-breakpoint
INSERT INTO issues (
  id, severity, type, title, description, project_id, provider_id,
  usage_event_id, workflow, suggested_action, technical_details_json,
  status, detected_at
)
SELECT
  lower(hex(randomblob(16))),
  'high',
  'missing rate',
  'Router attempt cost is unresolved',
  'The durable router attempt was normalized, but no effective rate was found.',
  u.project_id,
  u.provider_id,
  u.id,
  u.workflow,
  'Create or verify a rate version effective at the attempt completion timestamp.',
  json_object(
    'source', 'router_attempt_reconciliation',
    'external_event_id', u.external_event_id
  ),
  'open',
  CURRENT_TIMESTAMP
FROM usage_events u
WHERE u.calculation_status = 'unresolved'
  AND json_extract(u.metadata_json, '$.reconciled_from') = 'ai_task_attempts'
  AND NOT EXISTS (
    SELECT 1 FROM issues i
    WHERE i.usage_event_id = u.id AND i.type = 'missing rate'
  );
--> statement-breakpoint
INSERT INTO issues (
  id, severity, type, title, description, project_id, provider_id,
  usage_event_id, workflow, suggested_action, technical_details_json,
  status, detected_at
)
SELECT
  lower(hex(randomblob(16))),
  'critical',
  'telemetry mapping',
  'Router attempt could not be normalized',
  'A durable router attempt has no matching Cost Lab project or provider reference.',
  p.id,
  pr.id,
  NULL,
  r.workflow_id,
  'Add the missing Cost Lab reference row, then run protected router-attempt reconciliation.',
  json_object(
    'source', 'router_attempt_reconciliation',
    'attempt_id', a.id,
    'task_id', a.task_id,
    'project_slug', r.project_id,
    'provider_slug', a.provider_id,
    'model_name', a.model_id
  ),
  'open',
  CURRENT_TIMESTAMP
FROM ai_task_attempts a
JOIN ai_task_runs r ON r.task_id = a.task_id
LEFT JOIN projects p ON p.slug = r.project_id
LEFT JOIN providers pr ON pr.slug = a.provider_id
WHERE (p.id IS NULL OR pr.id IS NULL)
  AND NOT EXISTS (
    SELECT 1 FROM usage_events u
    WHERE u.external_event_id =
      a.task_id || ':' || a.attempt_number || ':' || a.attempt_type
  )
  AND NOT EXISTS (
    SELECT 1 FROM issues i
    WHERE i.type = 'telemetry mapping'
      AND json_extract(i.technical_details_json, '$.attempt_id') = a.id
  );
