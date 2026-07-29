-- Idempotent, local-only historical projection repair.
-- This script makes no network requests and performs no provider calls.

UPDATE ci_sources
SET enabled_before_archive = COALESCE(enabled_before_archive, enabled),
    status_before_archive = COALESCE(status_before_archive, latest_status),
    enabled = 0,
    latest_status = 'suspended_archived',
    next_due_at = NULL,
    updated_at = MAX(updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
WHERE company_id IN (SELECT id FROM ci_companies WHERE status = 'archived')
  AND (enabled <> 0 OR latest_status <> 'suspended_archived');

-- Project the latest unresolved evidence analysis into one current issue per evidence.
INSERT OR IGNORE INTO ci_operational_issues (
  id, fingerprint, issue_type, company_id, evidence_id, analysis_id, stage,
  safe_error_code, status, occurrence_count, preserved_work, failed_work,
  retryability, primary_action, primary_action_route, alternative_actions_json,
  first_seen_at, last_seen_at, last_operation_id
)
SELECT
  'remediation-analysis-' || a.id,
  'analysis|' || a.evidence_id || '|evidence_analysis|' ||
    CASE WHEN upper(COALESCE(a.unresolved_reason, '')) LIKE '%MAXIMUM%ATTEMPT%'
      THEN 'RETRY_LIMIT_REACHED' ELSE 'ANALYSIS_UNRESOLVED' END,
  'analysis', e.company_id, a.evidence_id, a.id, 'evidence_analysis',
  CASE WHEN upper(COALESCE(a.unresolved_reason, '')) LIKE '%MAXIMUM%ATTEMPT%'
    THEN 'RETRY_LIMIT_REACHED' ELSE 'ANALYSIS_UNRESOLVED' END, 'open',
  (SELECT COUNT(*) FROM ci_analyses x WHERE x.evidence_id = a.evidence_id AND x.status = 'unresolved'),
  'Immutable evidence and deterministic classifications remain available.',
  'AI analysis did not produce an acceptable evidence-grounded result.',
  'Safe to retry analysis without recollecting evidence.',
  'Retry analysis',
  '/competitive-intelligence/evidence/' || a.evidence_id,
  '[{"label":"Inspect attempts","route":"/competitive-intelligence/issues?category=analysis&evidence=' || a.evidence_id || '"},{"label":"Acknowledge insufficiency","action":"acknowledge_insufficient"}]',
  a.generated_at, a.generated_at, NULL
FROM ci_analyses a
JOIN ci_evidence e ON e.id = a.evidence_id
JOIN ci_companies c ON c.id = e.company_id
WHERE a.status = 'unresolved' AND c.status = 'active'
  AND a.id = (
    SELECT x.id FROM ci_analyses x
    WHERE x.evidence_id = a.evidence_id AND x.status = 'unresolved'
    ORDER BY x.generated_at DESC, x.id DESC LIMIT 1
  );

INSERT OR IGNORE INTO ci_issue_events (
  id, issue_id, operation_id, stage, safe_error_code, canonical_url,
  safe_details_json, pipeline_version, policy_version, occurred_at
)
SELECT
  'remediation-analysis-event-' || a.id,
  'remediation-analysis-' || a.id,
  NULL, 'evidence_analysis',
  CASE WHEN upper(COALESCE(a.unresolved_reason, '')) LIKE '%MAXIMUM%ATTEMPT%'
    THEN 'RETRY_LIMIT_REACHED' ELSE 'ANALYSIS_UNRESOLVED' END,
  e.canonical_url,
  json_object('analysis_id', a.id, 'historical_remediation', 1),
  a.analysis_version, a.policy_version, a.generated_at
FROM ci_analyses a
JOIN ci_evidence e ON e.id = a.evidence_id
WHERE EXISTS (
  SELECT 1 FROM ci_operational_issues oi
  WHERE oi.id = 'remediation-analysis-' || a.id
);

-- Project latest source/access faults. Recurrences remain visible in source checks.
INSERT OR IGNORE INTO ci_operational_issues (
  id, fingerprint, issue_type, company_id, source_id, stage, safe_error_code,
  status, occurrence_count, preserved_work, failed_work, retryability,
  primary_action, primary_action_route, alternative_actions_json,
  first_seen_at, last_seen_at, last_operation_id
)
SELECT
  'remediation-source-' || sc.id,
  'source|' || s.id || '|live_source_collection|' || COALESCE(sc.error_code, 'SOURCE_SCAN_FAILED'),
  'source', s.company_id, s.id, 'live_source_collection',
  COALESCE(sc.error_code, 'SOURCE_SCAN_FAILED'), 'open',
  (SELECT COUNT(*) FROM ci_source_checks x
    WHERE x.source_id = s.id AND x.status NOT IN ('captured','unchanged')),
  'Source configuration and earlier immutable evidence remain available.',
  'The latest live-source collection did not produce evidence.',
  CASE WHEN sc.error_code = 'ROBOTS_BLOCKED'
    THEN 'No automatic retry. Choose an allowed alternative or explicitly recheck policy.'
    ELSE 'A user-initiated retry is safe.' END,
  CASE WHEN sc.error_code = 'ROBOTS_BLOCKED' THEN 'Use archived snapshot' ELSE 'Retry source' END,
  '/competitive-intelligence/issues?category=source&code=' || COALESCE(sc.error_code, 'SOURCE_SCAN_FAILED'),
  '[{"label":"Add an allowed source","route":"/competitive-intelligence/companies/' || s.company_id || '"},{"label":"Submit public text","route":"/competitive-intelligence/evidence#capture"}]',
  MIN(sc.checked_at), MAX(sc.checked_at), NULL
FROM ci_sources s
JOIN ci_companies c ON c.id = s.company_id
JOIN ci_source_checks sc ON sc.source_id = s.id
WHERE c.status = 'active' AND sc.status NOT IN ('captured','unchanged')
  AND sc.id = (
    SELECT x.id FROM ci_source_checks x
    WHERE x.source_id = s.id AND x.status NOT IN ('captured','unchanged')
    ORDER BY x.checked_at DESC, x.id DESC LIMIT 1
  )
GROUP BY s.id;

INSERT OR IGNORE INTO ci_issue_events (
  id, issue_id, stage, safe_error_code, canonical_url, safe_details_json,
  pipeline_version, occurred_at
)
SELECT
  'remediation-source-event-' || sc.id,
  'remediation-source-' || sc.id,
  'live_source_collection',
  COALESCE(sc.error_code, 'SOURCE_SCAN_FAILED'),
  COALESCE(sc.final_url, sc.requested_url),
  json_object('source_check_id', sc.id, 'http_status', sc.http_status, 'historical_remediation', 1),
  'historical', sc.checked_at
FROM ci_source_checks sc
WHERE EXISTS (
  SELECT 1 FROM ci_operational_issues oi
  WHERE oi.id = 'remediation-source-' || sc.id
);

-- Project latest failed/unresolved profile scans without rewriting the scan.
INSERT OR IGNORE INTO ci_operational_issues (
  id, fingerprint, issue_type, company_id, scan_id, evidence_id, stage,
  safe_error_code, status, occurrence_count, preserved_work, failed_work,
  retryability, primary_action, primary_action_route, alternative_actions_json,
  first_seen_at, last_seen_at, last_operation_id
)
SELECT
  'remediation-profile-' || r.id,
  CASE WHEN r.status = 'unresolved' THEN 'profile_extraction|' ELSE 'scan|' END
    || r.company_id || '|' || COALESCE(r.safe_error_code, 'PROFILE_SCAN_FAILED') || '|'
    || CASE WHEN r.status = 'unresolved' THEN 'analysis' ELSE 'collection' END,
  CASE WHEN r.status = 'unresolved' THEN 'profile_extraction' ELSE 'scan' END,
  r.company_id, r.id,
  (SELECT se.evidence_id FROM ci_company_profile_scan_evidence se
    WHERE se.scan_id = r.id AND se.evidence_id IS NOT NULL
    ORDER BY se.canonical_url LIMIT 1),
  CASE WHEN r.status = 'unresolved' THEN 'profile_analysis' ELSE 'profile_collection' END,
  COALESCE(r.safe_error_code, 'PROFILE_SCAN_FAILED'), 'open',
  (SELECT COUNT(*) FROM ci_company_profile_scan_runs x
    WHERE x.company_id = r.company_id AND x.status = r.status
      AND COALESCE(x.safe_error_code, '') = COALESCE(r.safe_error_code, '')),
  CASE WHEN EXISTS (
    SELECT 1 FROM ci_company_profile_scan_evidence se
    WHERE se.scan_id = r.id AND se.evidence_id IS NOT NULL
  ) THEN 'Collected immutable evidence remains available.'
    ELSE 'Configuration and complete attempt history remain available.' END,
  CASE WHEN r.status = 'unresolved'
    THEN 'Profile extraction did not produce an acceptable result.'
    ELSE 'A later collection or persistence stage did not complete.' END,
  CASE WHEN EXISTS (
    SELECT 1 FROM ci_company_profile_scan_evidence se
    WHERE se.scan_id = r.id AND se.evidence_id IS NOT NULL
  ) THEN 'Safe to retry from collected evidence without refetching.'
    ELSE 'Review the access failure before retrying.' END,
  CASE WHEN EXISTS (
    SELECT 1 FROM ci_company_profile_scan_evidence se
    WHERE se.scan_id = r.id AND se.evidence_id IS NOT NULL
  ) THEN 'Retry from collected evidence' ELSE 'Choose an allowed source' END,
  '/competitive-intelligence/companies/' || r.company_id,
  '[{"label":"Inspect company history","route":"/competitive-intelligence/companies/' || r.company_id || '"},{"label":"Submit public text","route":"/competitive-intelligence/evidence#capture"}]',
  r.started_at, COALESCE(r.completed_at, r.started_at), NULL
FROM ci_company_profile_scan_runs r
JOIN ci_companies c ON c.id = r.company_id
WHERE r.status IN ('failed','unresolved') AND c.status = 'active'
  AND r.id = (
    SELECT x.id FROM ci_company_profile_scan_runs x
    WHERE x.company_id = r.company_id AND x.status IN ('failed','unresolved')
    ORDER BY x.started_at DESC, x.id DESC LIMIT 1
  );

INSERT OR IGNORE INTO ci_issue_events (
  id, issue_id, stage, safe_error_code, canonical_url, safe_details_json,
  pipeline_version, policy_version, occurred_at
)
SELECT
  'remediation-profile-event-' || r.id,
  'remediation-profile-' || r.id,
  CASE WHEN r.status = 'unresolved' THEN 'profile_analysis' ELSE 'profile_collection' END,
  COALESCE(r.safe_error_code, 'PROFILE_SCAN_FAILED'),
  (SELECT se.canonical_url FROM ci_company_profile_scan_evidence se
    WHERE se.scan_id = r.id ORDER BY se.canonical_url LIMIT 1),
  json_object('scan_id', r.id, 'historical_remediation', 1),
  r.scan_version, r.policy_version, COALESCE(r.completed_at, r.started_at)
FROM ci_company_profile_scan_runs r
WHERE EXISTS (
  SELECT 1 FROM ci_operational_issues oi
  WHERE oi.id = 'remediation-profile-' || r.id
);

-- Preserve historical scan associations as deterministic manifests and aliases.
INSERT OR IGNORE INTO ci_scan_manifest (
  id, scan_id, requested_url, final_url, aliases_json, source_class,
  access_mode, decision, score_json, collection_status, safe_error_code,
  evidence_id, created_at
)
SELECT
  'remediation-manifest-' || se.scan_id || '-' || lower(hex(randomblob(4))),
  se.scan_id, se.canonical_url, se.canonical_url,
  json_array(se.canonical_url),
  CASE WHEN se.canonical_url LIKE '%/solutions/%' THEN 'product_documentation'
    ELSE 'corporate_website' END,
  'collectable', 'collect_once',
  json_object('historical', 1),
  se.collection_status, se.error_code, se.evidence_id, r.started_at
FROM ci_company_profile_scan_evidence se
JOIN ci_company_profile_scan_runs r ON r.id = se.scan_id;

INSERT OR IGNORE INTO ci_evidence_aliases (
  evidence_id, requested_url, final_url, scan_id, created_at
)
SELECT se.evidence_id, se.canonical_url, se.canonical_url, se.scan_id, r.started_at
FROM ci_company_profile_scan_evidence se
JOIN ci_company_profile_scan_runs r ON r.id = se.scan_id
WHERE se.evidence_id IS NOT NULL;

-- A trailing-slash historical canonical may have been requested without it.
-- Keep the derived alias traceable without altering immutable evidence or scan rows.
INSERT OR IGNORE INTO ci_evidence_aliases (
  evidence_id, requested_url, final_url, scan_id, created_at
)
SELECT se.evidence_id, rtrim(se.canonical_url, '/'), se.canonical_url, se.scan_id, r.started_at
FROM ci_company_profile_scan_evidence se
JOIN ci_company_profile_scan_runs r ON r.id = se.scan_id
WHERE se.evidence_id IS NOT NULL
  AND se.canonical_url LIKE 'http%/%/'
  AND length(rtrim(se.canonical_url, '/')) > length('https://x');

-- Backfill every historical occurrence under its current stable fingerprint.
INSERT OR IGNORE INTO ci_issue_events (
  id, issue_id, operation_id, stage, safe_error_code, canonical_url,
  safe_details_json, pipeline_version, policy_version, occurred_at
)
SELECT
  'remediation-analysis-event-' || a.id,
  oi.id, NULL, 'evidence_analysis',
  CASE WHEN upper(COALESCE(a.unresolved_reason, '')) LIKE '%MAXIMUM%ATTEMPT%'
    THEN 'RETRY_LIMIT_REACHED' ELSE 'ANALYSIS_UNRESOLVED' END,
  e.canonical_url,
  json_object('analysis_id', a.id, 'historical_remediation', 1),
  a.analysis_version, a.policy_version, a.generated_at
FROM ci_analyses a
JOIN ci_evidence e ON e.id = a.evidence_id
JOIN ci_operational_issues oi ON oi.fingerprint =
  'analysis|' || a.evidence_id || '|evidence_analysis|' ||
  CASE WHEN upper(COALESCE(a.unresolved_reason, '')) LIKE '%MAXIMUM%ATTEMPT%'
    THEN 'RETRY_LIMIT_REACHED' ELSE 'ANALYSIS_UNRESOLVED' END
WHERE a.status = 'unresolved';

INSERT OR IGNORE INTO ci_issue_events (
  id, issue_id, operation_id, stage, safe_error_code, canonical_url,
  safe_details_json, pipeline_version, policy_version, occurred_at
)
SELECT
  'remediation-profile-event-' || r.id,
  oi.id, NULL,
  CASE WHEN r.status = 'unresolved' THEN 'profile_analysis' ELSE 'profile_collection' END,
  COALESCE(r.safe_error_code, 'PROFILE_SCAN_FAILED'),
  (SELECT se.canonical_url FROM ci_company_profile_scan_evidence se
    WHERE se.scan_id = r.id ORDER BY se.canonical_url LIMIT 1),
  json_object('scan_id', r.id, 'historical_remediation', 1),
  r.scan_version, r.policy_version, COALESCE(r.completed_at, r.started_at)
FROM ci_company_profile_scan_runs r
JOIN ci_operational_issues oi ON oi.fingerprint =
  CASE WHEN r.status = 'unresolved' THEN 'profile_extraction|' ELSE 'scan|' END
    || r.company_id || '|' || COALESCE(r.safe_error_code, 'PROFILE_SCAN_FAILED') || '|'
    || CASE WHEN r.status = 'unresolved' THEN 'analysis' ELSE 'collection' END
WHERE r.status IN ('failed','unresolved');

INSERT OR IGNORE INTO ci_issue_events (
  id, issue_id, operation_id, stage, safe_error_code, canonical_url,
  safe_details_json, pipeline_version, policy_version, occurred_at
)
SELECT
  'remediation-source-event-' || sc.id,
  oi.id, NULL, 'live_source_collection',
  COALESCE(sc.error_code, 'SOURCE_SCAN_FAILED'),
  COALESCE(sc.final_url, sc.requested_url),
  json_object('source_check_id', sc.id, 'http_status', sc.http_status, 'historical_remediation', 1),
  'historical', NULL, sc.checked_at
FROM ci_source_checks sc
JOIN ci_sources s ON s.id = sc.source_id
JOIN ci_operational_issues oi ON oi.fingerprint =
  'source|' || s.id || '|live_source_collection|' || COALESCE(sc.error_code, 'SOURCE_SCAN_FAILED')
WHERE sc.status NOT IN ('captured','unchanged');
