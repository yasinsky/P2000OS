-- Local-only UX fixture (load after dev-fixture.sql and dev-fixture-ux-candidates.sql):
-- one AI-filed event (on the Timeline, unreviewed) so the Confirm / Reject path can be walked.
INSERT OR IGNORE INTO ci_events (id, company_id, event_date, event_type, description, state, origin, confidence, operation_id, rejection_reason, created_at, reviewed_at) VALUES
  ('fx-evt-autofiled', 'fx-north', '2026-10-25', 'feature_announcement', 'Northwind launches an audit trail export', 'accepted', 'extracted', 92, NULL, NULL, '2026-11-08', NULL);
INSERT OR IGNORE INTO ci_event_evidence (event_id, evidence_id, excerpt, created_at) VALUES
  ('fx-evt-autofiled', 'fx-ev-pricing', 'Audit trail export is now available on all plans', '2026-11-08');
