# Email Intake 0.1 — Source-first foundation

Released 3 August 2026.

Backend Phase 2 reliable ingestion and Phase 3 structured parsing were deployed and live-verified on 4 August 2026. The visible application remains on the original D1 data source; this backend update does not claim an Inbox/Search/Review cutover.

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
- Postmark inbound now preserves checksum-verified raw MIME and webhook artifacts in private Supabase Storage, enforces delivery idempotency and verified-forwarder quarantine, and inserts one durable parse job.
- A new `email-intake-processor` Edge Function is dispatched immediately by `pg_net`, atomically claims queued work, and leaves scheduled recovery as the unchanged safety net.
- `postal-mime` decodes multipart structure, base64, quoted-printable, plain text, and HTML-only messages before feeding the extracted plain text to the same deterministic forwarded-header parser used by manual capture.
- Attachments are preserved in the existing private bucket with sanitized filenames, checksums, declared/detected types, sizes, deterministic paths, and 25 MiB/file plus 50 MiB/email limits recorded in the new RLS-enabled `ei_attachments` table.
- Parser attempts persist fresh candidate rows without displacing correction-derived selected candidates or overwriting corrected email columns. Exact duplicate fingerprints link new email/ingestion rows to their canonical email.
- Stable processing failures distinguish MIME parsing, unsupported encoding, attachment limits, raw download/checksum, Storage upload, and persistence failures without logging message bodies or bytes.

## Actions to enable the next phase

1. Provision Supabase environments with Auth, PostgreSQL, private Storage, pgvector, and Queues/pgmq.
2. Apply the PostgreSQL tenant schema, RLS, storage policies, signed-link routes, and isolation tests.
3. Configure Postmark Server, Inbound Message Stream, RawEmail, inbound domain/DNS, webhook URL, and secret.
4. Implement verified forwarding addresses and hashed, rotatable inbound tokens.
5. **Done for parse/attachments.** Source-first inbound, the structured-parsing Edge Function, immediate dispatch, and stalled-job recovery are deployed. Preview/search/embedding consumers remain later phases.
6. Continue Postmark retry/storage-failure, signed-preview-link, and authenticated cross-tenant browser acceptance tests before accepting production email. The Phase 3 fixture-equivalent live drill already covers immediate dispatch, MIME and attachment persistence, exact duplicates, atomic claims, recovery redispatch, correction preservation, anonymous attachment RLS denial, and cleanup.

## Complete ordered roadmap

1. **Done.** Reliable Postmark ingestion, raw MIME/payload Storage, idempotency, quarantine, durable job insertion, and stalled-job recovery.
2. **Structured parsing done; review UI remains.** MIME parsing, attachment preservation, candidate persistence, exact duplicate linkage, and correction-safe parser re-runs are deployed. Possible-duplicate review and the D1-to-Supabase UI cutover remain later product decisions.
3. Sanitized HTML artifacts, remote-content controls, protected preview links, PNG rendering, and object checksums/versioning.
4. Full review operations: boundary/recipient edits, duplicate decisions, explicit sender verification, retry/dead-letter controls, and stable issue codes.
5. Separate search documents, deterministic chunks, fake test embeddings, production provider abstraction, pgvector, PostgreSQL FTS, reciprocal-rank fusion, filters, and similar-email provenance.
6. Senders, organizations, generic-domain safeguards, collections/export, themes/suggestions, and filtered timelines.
7. Feature-flagged grounded questions with authorized chunks, claim-level email/chunk citations, note/source separation, and insufficient-evidence handling.
8. Retention and account deletion automation, observability, rate/content limits, secret redaction, complete fixture/unit/integration/e2e coverage, accessibility, recovery drills, and launch privacy/security review.
