# Email Intake 0.1 — Source-first foundation

Released 3 August 2026.

Backend Phase 2 reliable ingestion and Phase 3 structured parsing were deployed and live-verified on 4 August 2026. The visible application remains on the original D1 data source; this backend update does not claim an Inbox/Search/Review cutover.

## Release-note rule

Every new release-note entry must keep three explicit dimensions together:

1. **What changed** — the observable implementation, schema, runtime, or product behavior.
2. **Why it was done** — the problem, risk, ambiguity, or operating constraint the change addresses.
3. **Goal and user value** — the product goal advanced and the concrete value delivered to a PMM OS user.

Verification and release boundaries remain separate: locally verified work is not described as deployed, and a backend capability is not described as visible in the D1-backed UI until that data-source boundary actually changes.

## Released 4 August 2026 · Phase 4 safe previews

### What changed

- Added a separate durable `generate_email_preview` job, atomic claim RPC, Vault-authenticated `pg_net` dispatcher, capped retry/backoff state, stalled/due redispatch, and bounded gap healing.
- Added RLS-enabled `ei_preview_generations` and `ei_preview_artifacts` ledgers with tenant consistency triggers, active-job convergence, immutable content-addressed paths, generation/source uniqueness, exact content types, checksums, byte sizes, and 1200 × 1600 PNG constraints.
- Added deterministic preview policy `safe-preview-v1`: canonical original-email fields only, strict pinned sanitizer allowlist, a second parsed-DOM invariant scan, one hash-bound application stylesheet, and a restrictive no-network CSP.
- Added a dedicated Cloudflare Browser Run Worker that accepts no URL, requires its own secret, disables JavaScript/cache, creates a fresh context, aborts every request, and returns only an exact fixed-size PNG plus bounded renderer metadata.
- Added a Supabase preview processor that immutably uploads/reuses paired HTML/PNG objects, validates renderer status/content/signature/IHDR/size, detects stale input and artifact conflicts, and never changes ingestion/parsing success.
- Added a follow-up uniqueness migration so changed sources can create new preview jobs and generations without weakening the one-parse-job-per-ingestion invariant.
- Added an owner-authorized signed-link route using the request-scoped RLS client, current-source recomputation, object checksum/size verification, a hard-coded 60-second TTL, and private/no-store headers.
- Added focused preview/renderer/signed-link security tests and `scripts/verify-email-intake-phase-4.mjs` for the non-production live drill.

### Why it was done

Email evidence needs a readable derivative, but rendering forwarded MIME HTML directly would reintroduce tracking, executable content, note/body confusion, and tenant leakage. Tying preview work to ingestion or parsing would also let a renderer outage damage source preservation. Phase 4 therefore makes previews non-authoritative, separately recoverable, deterministic, private, and auditable.

### Goal and user value

This advances Email Intake's goal of turning forwarded email into trustworthy evidence. Users gain a traceable, readable record whose bytes can be verified, whose remote content cannot contact senders or trackers, and whose temporary access is granted only to the owner—while the preserved `.eml` remains authoritative and successful intake continues even when preview infrastructure fails.

### Verification and boundary

- 146 repository tests, strict TypeScript, lint, the Vinext production build, and all five renderer tests pass; the fifth test is a real Browser Run network-blocking canary.
- The isolated renderer, both Phase 4 migrations, and the parser/preview/recovery functions are deployed to linked non-production infrastructure. The Phase 3 regression and extended Phase 4 live drill pass with zero temporary rows remaining.
- Live evidence includes 687 ms preview dispatch, paired checksum/size-verified artifacts, exact 1200 × 1600 PNG output, zero allowed renderer requests, changed-source regeneration, atomic claim convergence, partial/stalled recovery, preserved parsing status, owner-only expiring links, and anonymous/second-tenant denial.
- Inbox, Search, Review, corrections, source download, and Detail remain D1-backed. The new signed-link route is not called by the D1 detail page, and no fake preview button or metadata is exposed.
- The owner-authorized signed-link route is published in the private Sites release. The release still exposes no preview control because the D1 Detail page does not read Supabase preview records.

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

## Actions to complete Phase 4 and enable the next phase

1. **Done for the linked non-production backend.** Provision Supabase Auth, PostgreSQL, and private Storage. `pgvector` and `pgmq` remain later-phase choices; the current durable ledger intentionally uses PostgreSQL rows, `pg_net`, and scheduled recovery.
2. **Done through the linked Phase 4 backend.** Apply the tenant schema, RLS, Storage policies, protected routes, and isolation tests.
3. **Partially done.** Configure the Postmark Server, Inbound Message Stream, RawEmail, webhook URL, and secret; production inbound-domain DNS remains an explicit enablement step.
4. **Done.** Implement verified forwarding addresses and hashed, rotatable inbound tokens.
5. **Done for parse/attachments.** Source-first inbound, structured parsing, immediate dispatch, and stalled-job recovery are deployed.
6. **Done for linked non-production and the private Sites release.** The isolated Browser Run Worker, Phase 4 migrations/functions, Phase 3 regression, extended Phase 4 live drill, committed source snapshot, and application signed-link route are published.
7. Continue Postmark storage-failure and authenticated browser acceptance tests before accepting production email.

## Complete ordered roadmap

1. **Done.** Reliable Postmark ingestion, raw MIME/payload Storage, idempotency, quarantine, durable job insertion, and stalled-job recovery.
2. **Structured parsing done; review UI remains.** MIME parsing, attachment preservation, candidate persistence, exact duplicate linkage, and correction-safe parser re-runs are deployed. Possible-duplicate review and the D1-to-Supabase UI cutover remain later product decisions.
3. **Backend and protected route deployed and live-verified; UI cutover remains separate.** Sanitized HTML artifacts, remote-content controls, protected preview links, isolated PNG rendering, object checksums/versioning, source-change regeneration, and preview-only recovery.
4. Full review operations: boundary/recipient edits, duplicate decisions, explicit sender verification, retry/dead-letter controls, and stable issue codes.
5. Separate search documents, deterministic chunks, fake test embeddings, production provider abstraction, pgvector, PostgreSQL FTS, reciprocal-rank fusion, filters, and similar-email provenance.
6. Senders, organizations, generic-domain safeguards, collections/export, themes/suggestions, and filtered timelines.
7. Feature-flagged grounded questions with authorized chunks, claim-level email/chunk citations, note/source separation, and insufficient-evidence handling.
8. Retention and account deletion automation, observability, rate/content limits, secret redaction, complete fixture/unit/integration/e2e coverage, accessibility, recovery drills, and launch privacy/security review.
