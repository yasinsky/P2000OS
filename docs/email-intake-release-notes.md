# Email Intake 0.1 — Source-first foundation

Released 3 August 2026.

## Implemented

- Email Intake is available as the third PMM OS module and is linked from the main page.
- Inbox, Search, Review Queue, Email Detail, Settings, and Release Notes are available.
- Production starts empty; no sample emails or fake metrics are inserted.
- Manual private capture persists the complete submitted source, SHA-256 checksum, byte count, and ingestion identity before deterministic parsing.
- Capture retries are idempotent by workspace and source checksum.
- Gmail, Apple Mail, Outlook, generic, and selected localized forward patterns are parsed into candidates with confidence and warnings.
- User notes, original bodies, participants, candidate values, corrections, duplicates, and processing jobs remain distinct and traceable.
- Exact duplicates are linked; preserved ingestions are never deleted.
- Source download is protected by the private application boundary and privacy headers.
- Keyword search identifies subject, source-email, and user-note matches.
- Subject, original sender, and sent date corrections are auditable and leave source/parsing history intact.
- Migration, Drizzle schema, tests, architecture, security boundary, limitations, and next phases are documented.

## Actions to enable the next phase

1. Provision Supabase environments with Auth, PostgreSQL, private Storage, pgvector, and Queues/pgmq.
2. Apply the PostgreSQL tenant schema, RLS, storage policies, signed-link routes, and isolation tests.
3. Configure Postmark Server, Inbound Message Stream, RawEmail, inbound domain/DNS, webhook URL, and secret.
4. Implement verified forwarding addresses and hashed, rotatable inbound tokens.
5. Deploy source-first inbound and durable background Edge Functions.
6. Run Postmark fixture, retry, malicious-content, signed-link, and cross-tenant acceptance tests before accepting production email.

## Complete ordered roadmap

1. Reliable Postmark ingestion, raw MIME/payload Storage, idempotency, quarantine, durable queue insertion, and stalled-job recovery.
2. MIME parsing, attachment preservation, richer forwarding patterns, candidate persistence, exact/possible duplicate review, and parser re-runs that preserve corrections.
3. Sanitized HTML artifacts, remote-content controls, protected preview links, PNG rendering, and object checksums/versioning.
4. Full review operations: boundary/recipient edits, duplicate decisions, explicit sender verification, retry/dead-letter controls, and stable issue codes.
5. Separate search documents, deterministic chunks, fake test embeddings, production provider abstraction, pgvector, PostgreSQL FTS, reciprocal-rank fusion, filters, and similar-email provenance.
6. Senders, organizations, generic-domain safeguards, collections/export, themes/suggestions, and filtered timelines.
7. Feature-flagged grounded questions with authorized chunks, claim-level email/chunk citations, note/source separation, and insufficient-evidence handling.
8. Retention and account deletion automation, observability, rate/content limits, secret redaction, complete fixture/unit/integration/e2e coverage, accessibility, recovery drills, and launch privacy/security review.
