-- Local-only navigation fixture. Load db/dev-fixture.sql first.
-- Two dossier versions with a real fixture evidence link; no AI calls.
INSERT OR IGNORE INTO ci_dossiers
(id, company_id, version, status, title, markdown, composed_at) VALUES
('fx-ux-dossier-v1', 'fx-north', 1, 'superseded', 'Northwind navigation fixture', 'Northwind pricing and plans', '2026-11-01'),
('fx-ux-dossier-v2', 'fx-north', 2, 'active', 'Northwind navigation fixture', 'Northwind pricing and plans', '2026-11-02');
INSERT OR IGNORE INTO ci_dossier_sections
(dossier_id, section_key, position, title, audience_tags_json, readiness, newest_evidence_at, window_days, body_json)
SELECT id, 'snapshot', 1, 'Who they are', '["marketing"]', 'ready', '2026-11-01', 365, '{"question": "What does Northwind offer?", "items": [{"text": "Northwind offers audit-ready reporting for CFOs in the EU.", "refs": ["evidence:fx-ev-pricing"], "href": "/competitive-intelligence/evidence/fx-ev-pricing"}], "prose": [], "citations": {"evidence:fx-ev-pricing": {"key": "evidence:fx-ev-pricing", "kind": "evidence", "id": "fx-ev-pricing", "label": "Northwind pricing and plans", "href": "/competitive-intelligence/evidence/fx-ev-pricing", "evidence": []}}}'
FROM ci_dossiers WHERE id IN ('fx-ux-dossier-v1', 'fx-ux-dossier-v2');
