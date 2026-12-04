-- UX-02 fixture: persisted Timeline candidate outcomes for one request, for walking recovery locally.
-- Load after db/dev-fixture.sql. Local D1 only. Idempotent: every row uses a fixed id.
-- Request 11111111-1111-4111-8111-111111111111 has Northwind (one proposed, one accepted, one rejected candidate)
-- and Tangelo (a failed run with no candidates).
INSERT OR IGNORE INTO ci_operations (id, operation_type, correlation_key, state, stage, message, initiator, company_id, created_at, completed_units, total_units) VALUES
  ('fx-op-cand-north', 'event_extraction', 'chat-events:11111111-1111-4111-8111-111111111111:fx-north', 'awaiting_review', 'review', 'Timeline candidates ready for review.', 'user', 'fx-north', '2026-11-08', 3, 3),
  ('fx-op-cand-tangelo', 'event_extraction', 'chat-events:11111111-1111-4111-8111-111111111111:fx-tangelo', 'failed', 'failed', 'Event extraction stopped before it finished. Nothing was saved.', 'user', 'fx-tangelo', '2026-11-08', 0, 1);

INSERT OR IGNORE INTO ci_events (id, company_id, event_date, event_type, description, state, origin, confidence, operation_id, rejection_reason, created_at, reviewed_at) VALUES
  ('fx-evt-cand-proposed', 'fx-north', '2026-10-20', 'feature_announcement', 'Northwind adds iXBRL tagging to Enterprise plans', 'proposed', 'extracted', 80, 'fx-op-cand-north', NULL, '2026-11-08', NULL),
  ('fx-evt-cand-accepted', 'fx-north', '2026-10-01', 'partnership', 'Northwind partners with Contoso for integrations', 'accepted', 'extracted', 85, 'fx-op-cand-north', NULL, '2026-11-08', '2026-11-09'),
  ('fx-evt-cand-rejected', 'fx-north', '2026-09-15', 'other', 'Northwind publishes a pricing page', 'rejected', 'extracted', 55, 'fx-op-cand-north', 'irrelevant', '2026-11-08', '2026-11-09');
INSERT OR IGNORE INTO ci_event_evidence (event_id, evidence_id, excerpt, created_at) VALUES
  ('fx-evt-cand-proposed', 'fx-ev-pricing', 'Enterprise plans include iXBRL tagging', '2026-11-08'),
  ('fx-evt-cand-accepted', 'fx-ev-pricing', 'Northwind partners with Contoso for integrations', '2026-11-08'),
  ('fx-evt-cand-rejected', 'fx-ev-pricing', 'Northwind pricing.', '2026-11-08');

-- A second mention of the Contoso partnership, from another source and worded differently: Changes folds it into one change.
INSERT OR IGNORE INTO ci_events (id, company_id, event_date, event_type, description, state, origin, confidence, rationale, created_at, reviewed_at) VALUES
  ('fx-evt-cand-dup', 'fx-north', '2026-10-02', 'partnership', 'Northwind partners with Contoso on integration work', 'accepted', 'extracted', 60, 'Strengthens their integration story against ours.', '2026-11-10', NULL);
INSERT OR IGNORE INTO ci_event_evidence (event_id, evidence_id, excerpt, created_at) VALUES
  ('fx-evt-cand-dup', 'fx-ev-deck', 'Contoso integration', '2026-11-10');
