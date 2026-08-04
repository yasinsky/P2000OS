# Email Intake 0.1 — Source-first foundation

Released 3 August 2026.

Backend Phase 2 reliable ingestion, Phase 3 structured parsing, the candidate nullability hotfix, and the owner-scoped Supabase UI cutover were deployed or locally accepted on 4 August 2026. The local authenticated application now shows the records written by the live Postmark pipeline.

## Release-note rule

Every new release-note entry must keep three explicit dimensions together:

1. **What changed** — the observable implementation, schema, runtime, or product behavior.
2. **Why it was done** — the problem, risk, ambiguity, or operating constraint the change addresses.
3. **Goal and user value** — the product goal advanced and the concrete value delivered to a PMM OS user.

Verification and release boundaries remain separate: locally verified work is not described as hosted, and a backend capability is not described as visible until its authenticated browser flow is accepted.

## Released 4 August 2026 · Supabase UI cutover and parser hotfix

### What changed

- Changed Inbox, Search, Review Queue, Email Detail, source download, corrections, and navigation counts from the legacy D1 repository to the request-scoped Supabase session and owner RLS.
- Added distinct failed-ingestion and quarantined-source presentation so preserved failures without a normalized email remain visible.
- Made parser candidate JSON nullable for genuinely missing fields and deployed `email-intake-processor` version 10.
- Added an authenticated owner-scoped correction RPC that atomically records immutable correction history, selects the new manual candidate, and updates only the chosen derived field.
- Removed the manual D1 capture form from the visible Inbox and replaced it with instructions for the live personalized Postmark address.

### Why it was done

Postmark was correctly preserving and processing live mail in Supabase, while the local application still queried D1. That split made successful Gmail and CtrlPrint deliveries look absent and prevented the visible Review workflow from demonstrating the functioning pipeline.

### Goal and user value

The Email Intake screens now show the same owner-owned evidence ledger that receives production-like inbound mail. A user can forward an email, see it in Review or duplicate-filtered Search, inspect source provenance and processing history, download the preserved MIME, and make an auditable correction without changing the source.

### Verification and boundary

- 158 repository tests, lint, strict TypeScript, the Vinext production build, and `git diff --check` pass.
- The correction migration is applied to the linked Supabase project; the parser hotfix and inbound function are deployed.
- Authenticated local browser acceptance at port 3002 shows 9 preserved emails and 7 records needing review: four recent real Gmail forwards plus three earlier processing failures.
- The real CtrlPrint forward is visible as an exact duplicate with `Forwarded by dmitriy@ctrlprint.se`; the Gmail Detail record shows `Forwarded by yasinsky.dv@gmail.com`.
- This is a local application cutover. No Sites application publish, DNS, capture-domain, feature-flag, or Inbox cutover outside this local code change is claimed.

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
- At the time of the Phase 4 backend release, Inbox, Search, Review, corrections, source download, and Detail remained D1-backed. The later Supabase UI cutover above supersedes that application boundary.
- The owner-authorized signed-link route was published in the private Sites release. The current Supabase Detail still exposes no preview control because wiring the stored preview artifacts remains separate.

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
3. **Done for the existing inbound domain.** Postmark Server, Inbound Message Stream, RawEmail, webhook URL, and secret are configured without a DNS or domain change.
4. **Done.** Implement verified forwarding addresses and hashed, rotatable inbound tokens.
5. **Done for parse/attachments.** Source-first inbound, structured parsing, immediate dispatch, and stalled-job recovery are deployed.
6. **Done for linked non-production and the private Sites release.** The isolated Browser Run Worker, Phase 4 migrations/functions, Phase 3 regression, extended Phase 4 live drill, committed source snapshot, and application signed-link route are published.
7. **Done for the Supabase cutover.** Authenticated browser acceptance covers Gmail review items, the CtrlPrint duplicate, Detail provenance, Search filtering, and Review counts. Storage-failure drills remain separate resilience coverage.

## Complete ordered roadmap

1. **Done.** Reliable Postmark ingestion, raw MIME/payload Storage, idempotency, quarantine, durable job insertion, and stalled-job recovery.
2. **Structured parsing and Supabase Review UI done.** MIME parsing, attachment preservation, nullable candidate persistence, exact duplicate linkage, correction-safe parser re-runs, and the D1-to-Supabase UI cutover are complete. Possible-duplicate decisions remain later work.
3. **Backend and protected route deployed and live-verified.** Sanitized HTML artifacts, remote-content controls, protected preview links, isolated PNG rendering, object checksums/versioning, source-change regeneration, and preview-only recovery are complete; visible artifact controls remain separate.
4. Full review operations: boundary/recipient edits, duplicate decisions, explicit sender verification, retry/dead-letter controls, and stable issue codes.
5. Separate search documents, deterministic chunks, fake test embeddings, production provider abstraction, pgvector, PostgreSQL FTS, reciprocal-rank fusion, filters, and similar-email provenance.
6. Senders, organizations, generic-domain safeguards, collections/export, themes/suggestions, and filtered timelines.
7. Feature-flagged grounded questions with authorized chunks, claim-level email/chunk citations, note/source separation, and insufficient-evidence handling.
8. Retention and account deletion automation, observability, rate/content limits, secret redaction, complete fixture/unit/integration/e2e coverage, accessibility, recovery drills, and launch privacy/security review.
