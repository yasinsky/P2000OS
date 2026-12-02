-- Small populated fixture for walking the UI locally (npm run dev:fixture). Idempotent: every row uses a fixed id.
-- Two organisations (one self), one regulator, one held source, an error-page capture, 60 accepted signals
-- (for pagination), a thread whose predecessor is old, partners, regulations, and two open review sets with a repeat.
INSERT OR IGNORE INTO ci_companies (id, name, slug, website_url, notes, category, is_self) VALUES
  ('fx-self', 'Acme Reporting (you)', 'fx-acme', 'https://acme.example', 'Our own company.', 'competitor', 1),
  ('fx-north', 'Northwind Cloud', 'fx-northwind', 'https://northwind.example', 'Competitor with a cloud reporting suite.', 'competitor', 0),
  ('fx-tangelo', 'Tangelo', 'fx-tangelo', 'https://tangelo.example', 'Name shared with an unrelated organisation.', 'competitor', 0),
  ('fx-reg', 'Reg Authority', 'fx-regauth', 'https://regauth.example', 'A regulator.', 'industry_governance', 0);

INSERT OR IGNORE INTO ci_sources (id, company_id, label, url, canonical_url, monitoring_state, register_note) VALUES
  ('fx-src-north', 'fx-north', 'Northwind pricing', 'https://northwind.example/pricing', 'https://northwind.example/pricing', 'monitor', NULL),
  ('fx-src-tangelo', 'fx-tangelo', 'jointangelo.example', 'https://jointangelo.example/about', 'https://jointangelo.example/about', 'blocked', 'Identity mismatch: this source may belong to a different organisation than Tangelo. No category terms found.');

INSERT OR IGNORE INTO ci_evidence (id, company_id, source_id, version_number, title, canonical_url, retrieved_at, original_content, normalized_content, original_hash, normalized_hash) VALUES
  ('fx-ev-pricing', 'fx-north', 'fx-src-north', 1, 'Northwind pricing and plans', 'https://northwind.example/pricing', '2026-11-01',
   'Northwind pricing. CFOs in the EU get audit-ready reporting. Enterprise plans include iXBRL tagging and support for CSRD. Northwind partners with Contoso for integrations.',
   'Northwind pricing. CFOs in the EU get audit-ready reporting. Enterprise plans include iXBRL tagging and support for CSRD. Northwind partners with Contoso for integrations.', 'fxh1', 'fxn1'),
  ('fx-ev-404', 'fx-north', NULL, 1, '404 | Northwind', 'https://northwind.example/missing', '2026-11-02', 'Sorry, we could not find that page.', 'Sorry, we could not find that page.', 'fxh2', 'fxn2'),
  ('fx-ev-tangelo', 'fx-tangelo', 'fx-src-tangelo', 1, 'Tangelo: a juice bar', 'https://jointangelo.example/about', '2026-11-03',
   'Tangelo is a juice bar chain. We opened a new store in Lisbon and hired a head chef.', 'Tangelo is a juice bar chain. We opened a new store in Lisbon and hired a head chef.', 'fxh3', 'fxn3'),
  ('fx-ev-reg', 'fx-reg', NULL, 1, 'Reg Authority consultation', 'https://regauth.example/consult', '2026-11-04',
   'Reg Authority opens a consultation on CSRD digital tagging for listed companies.', 'Reg Authority opens a consultation on CSRD digital tagging for listed companies.', 'fxh4', 'fxn4');

-- 60 accepted Northwind signals (paging and filters).
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60)
INSERT OR IGNORE INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, reviewed_at, created_at)
SELECT 'fx-sig-' || i, 'fx-north', 'Northwind states claim number ' || i || ' about reporting for finance teams.', 'northwind states claim number ' || i, (i % 4) + 1, 80, 'accepted', '2026-11-05', '2026-11-05' FROM n;
INSERT OR IGNORE INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, created_at)
SELECT id, 'fx-ev-pricing', 'span-' || id, 'CFOs in the EU get audit-ready reporting.', '2026-11-05' FROM ci_signals WHERE id GLOB 'fx-sig-[0-9]*';
INSERT OR IGNORE INTO ci_signal_relations (signal_id, relation_type, value) VALUES
  ('fx-sig-1', 'role', 'CFO'), ('fx-sig-2', 'role', 'CFO'), ('fx-sig-3', 'geography', 'EU');

-- Tangelo material from the held source: one unreviewed signal, one proposed event.
INSERT OR IGNORE INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, created_at) VALUES
  ('fx-sig-tangelo', 'fx-tangelo', 'Tangelo opened a new store in Lisbon.', 'tangelo opened a new store in lisbon', 1, 70, 'proposed', '2026-11-03');
INSERT OR IGNORE INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, created_at) VALUES
  ('fx-sig-tangelo', 'fx-ev-tangelo', 'span-tangelo', 'We opened a new store in Lisbon', '2026-11-03');

-- A thread: an old release, and a recent update whose predecessor is far outside a short window.
INSERT OR IGNORE INTO ci_events (id, company_id, event_date, event_type, description, state, origin, manual_note, created_at, reviewed_at) VALUES
  ('fx-evt-old', 'fx-north', '2024-03-01', 'release', 'Northwind releases Reporting 1.0', 'accepted', 'manual', 'Fixture: from the release notes.', '2026-11-05', '2026-11-05'),
  ('fx-evt-new', 'fx-north', '2026-10-15', 'release', 'Northwind releases Reporting 2.0', 'accepted', 'manual', 'Fixture: from the release notes.', '2026-11-05', '2026-11-05'),
  ('fx-evt-tangelo', 'fx-tangelo', '2026-11-01', 'market_event', 'Tangelo opens a Lisbon store', 'proposed', 'extracted', NULL, '2026-11-03', NULL);
UPDATE ci_events SET related_event_id = 'fx-evt-old' WHERE id = 'fx-evt-new';
INSERT OR IGNORE INTO ci_event_evidence (event_id, evidence_id, excerpt, created_at) VALUES
  ('fx-evt-tangelo', 'fx-ev-tangelo', 'We opened a new store in Lisbon', '2026-11-03');

-- Partners: one accepted and linked to two signals, one proposed.
INSERT OR IGNORE INTO ci_company_partners (id, company_id, name, normalized_name, relationship, state, origin, created_at, reviewed_at) VALUES
  ('fx-partner-contoso', 'fx-north', 'Contoso', 'contoso', 'integration', 'accepted', 'manual', '2026-11-05', '2026-11-05'),
  ('fx-partner-fabrikam', 'fx-north', 'Fabrikam', 'fabrikam', 'partner', 'proposed', 'ai', '2026-11-05', NULL);
INSERT OR IGNORE INTO ci_entity_links (subject_type, subject_id, entity_kind, entity_id, entity_name, origin, created_at) VALUES
  ('signal', 'fx-sig-1', 'partner', 'fx-partner-contoso', 'Contoso', 'rule', '2026-11-05'),
  ('signal', 'fx-sig-2', 'partner', 'fx-partner-contoso', 'Contoso', 'rule', '2026-11-05');

-- Regulations companies mention: one tracked, one ignored, one undecided (from signals/statements).
INSERT OR IGNORE INTO ci_regulations (slug, name, state, decided_at) VALUES
  ('csrd', 'CSRD', 'tracked', '2026-11-05'),
  ('sfdr', 'SFDR', 'ignored', '2026-11-05');

-- Two open signal review sets proposing the same statement (repeat across sets).
INSERT OR IGNORE INTO ci_operations (id, operation_type, state, stage, message, initiator, company_id, created_at) VALUES
  ('fx-op-1', 'signal_extraction', 'awaiting_review', 'review', 'Signals ready for review.', 'user', 'fx-north', '2026-11-06'),
  ('fx-op-2', 'signal_extraction', 'awaiting_review', 'review', 'Signals ready for review.', 'user', 'fx-north', '2026-11-07');
INSERT OR IGNORE INTO ci_signals (id, company_id, statement, normalized_statement, claim_type, confidence, state, operation_id, created_at) VALUES
  ('fx-sig-p1', 'fx-north', 'Northwind supports iXBRL tagging for enterprise plans.', 'northwind supports ixbrl tagging for enterprise plans', 1, 85, 'proposed', 'fx-op-1', '2026-11-06'),
  ('fx-sig-p2', 'fx-north', 'Northwind supports iXBRL tagging for enterprise plans.', 'northwind supports ixbrl tagging for enterprise plans', 1, 82, 'proposed', 'fx-op-2', '2026-11-07');
INSERT OR IGNORE INTO ci_signal_evidence (signal_id, evidence_id, span_id, excerpt, created_at) VALUES
  ('fx-sig-p1', 'fx-ev-pricing', 'span-p1', 'Enterprise plans include iXBRL tagging', '2026-11-06'),
  ('fx-sig-p2', 'fx-ev-pricing', 'span-p2', 'Enterprise plans include iXBRL tagging', '2026-11-07');

-- Two pending profile scans for our own company proposing the same Context text (repeat across sets).
INSERT OR IGNORE INTO ci_company_profile_scan_runs (id, company_id, trigger, status, company_updated_at, instruction_version, schema_version, scan_version, started_at, completed_at) VALUES
  ('fx-scan-1', 'fx-self', 'manual', 'pending_review', '2026-11-01', '1', '1', '1', '2026-11-06', '2026-11-06'),
  ('fx-scan-2', 'fx-self', 'manual', 'pending_review', '2026-11-01', '1', '1', '1', '2026-11-07', '2026-11-07');
INSERT OR IGNORE INTO ci_company_field_suggestions (id, scan_id, company_id, field_name, operation, suggested_value_json, confidence, rationale, evidence_references_json, status) VALUES
  ('fx-sug-1a', 'fx-scan-1', 'fx-self', 'notes', 'replace', '"Cloud reporting suite for finance teams."', 90, 'Stated on the home page.', '[]', 'pending'),
  ('fx-sug-1b', 'fx-scan-1', 'fx-self', 'legalEntities', 'add', '["Acme Reporting Ltd"]', 70, 'Footer legal name.', '[]', 'pending'),
  ('fx-sug-2a', 'fx-scan-2', 'fx-self', 'notes', 'replace', '"Cloud  reporting suite for finance teams."', 88, 'Stated on the about page.', '[]', 'pending'),
  ('fx-sug-2b', 'fx-scan-2', 'fx-self', 'socialUrls', 'add', '["https://social.example/acme"]', 65, 'Linked in the footer.', '[]', 'pending');

-- Products named only in files: a slide deck, a release-notes entry and a forwarded email (Northwind profile, "Products and features").
INSERT OR IGNORE INTO ci_evidence (id, company_id, source_id, version_number, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json, media_type) VALUES
  ('fx-ev-deck', 'fx-north', NULL, 1, 'Northwind sales deck.pptx', '2026-11-06',
   '# Northwind sales deck

## Slide 1

Northwind Cloud Reporting
Close the books faster

## Slide 2

Agenda
What we cover

## Slide 3

Northwind Board Packs
Assemble the board pack in one place', '# Northwind sales deck

## Slide 1

Northwind Cloud Reporting
Close the books faster

## Slide 2

Agenda
What we cover

## Slide 3

Northwind Board Packs
Assemble the board pack in one place', 'fxh5', 'fxn5', '{"acquisition":"user_submitted_text","file":{"name":"Northwind sales deck.pptx","type":"pptx","pages":3}}', 'text/plain'),
  ('fx-ev-release', 'fx-north', NULL, 1, 'Northwind release 7.3', '2026-11-07', '- Fixed export of footnotes.', '- Fixed export of footnotes.', 'fxh6', 'fxn6',
   '{"importKind":"release_notes_file","sourceClass":"release_notes","entryId":"fx-rel-73","product":"Consolidation Engine","vendor":"Northwind"}', 'text/markdown'),
  ('fx-ev-mail', 'fx-north', NULL, 1, 'Fwd: Introducing Audit Trail', '2026-11-08', 'Hi team, details below.', 'Hi team, details below.', 'fxh7', 'fxn7',
   '{"acquisition":"user_submitted_text","emailId":"fx-mail-1","file":{"name":"audit.eml","type":"eml","pages":1}}', 'text/plain');
