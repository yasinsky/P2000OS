# Email Intake

Email Intake is the source-first email evidence module in PMM OS. Release 0.1 provides a private-workspace path for manually preserving forwarded source, deterministically separating a forwarding note from the original email, reviewing uncertain fields, retaining corrections, and searching the result without treating commentary as source language. The Supabase backend now also accepts preserved Postmark MIME through a deployed structured-parsing processor; that backend data is not wired into the D1-backed UI yet.

## Product boundary

The released module owns:

- manual forwarded-source capture inside the private PMM OS access boundary;
- source checksum, byte count, ingestion state, and protected `.eml` download;
- deterministic forwarding-boundary and header parsing;
- normalized email, participant, annotation, candidate, duplicate, correction, and processing-job records;
- Inbox, Search, Review Queue, Email Detail, Settings, and Release Notes screens;
- transparent keyword retrieval across subject, sender, source body, and user note.

The deployed backend now owns Postmark preservation, Supabase Auth/PostgreSQL/private Storage, RLS, immediate `pg_net` processor dispatch, stalled-job recovery, MIME decoding, attachment preservation, parser candidates, and exact-duplicate links. It does not yet claim a D1-to-Supabase UI cutover, generated/sanitized HTML or PNG artifacts, embeddings, pgvector search, possible-duplicate review UI, organization/theme views, or grounded questions. Those remain ordered follow-up phases.

## Repository tree

```text
app/email-intake/
  page.tsx
  emails/[emailId]/page.tsx
  review/page.tsx
  search/page.tsx
  settings/page.tsx
  release-notes/page.tsx
app/api/v1/email-intake/
  captures/route.ts
  emails/[emailId]/corrections/route.ts
  emails/[emailId]/source/route.ts
components/
  email-intake-actions.tsx
  email-intake-ui.tsx
lib/email-intake/
  parser.ts
  repository.ts
  service.ts
  types.ts
supabase/functions/
  _shared/forwarded-parser.ts
  _shared/mime-parser.ts
  email-intake-processor/index.ts
  email-intake-recovery/index.ts
  postmark-inbound/index.ts
supabase/migrations/
  20260804120000_email_intake_phase_3_structured_parsing.sql
  20260804121000_configure_email_intake_processor_url.sql
drizzle/0011_email_intake_foundation.sql
tests/email-intake.test.ts
tests/email-intake-mime.test.ts
scripts/verify-email-intake-phase-3.mjs
```

## Processing state

```text
Manual private capture
  -> validate bounded input
  -> SHA-256 source checksum
  -> insert preserved ingestion and complete submitted source
  -> deterministic forwarded-email parser
  -> email, participant, note, and candidate records
  -> exact fingerprint check
  -> completed processing-job ledger
  -> processed | needs_review | duplicate

Postmark inbound
  -> immutable raw MIME + payload preservation in private Storage
  -> durable parse_forwarded_email job insert
  -> immediate pg_net dispatch (recovery requeues remain a safety net)
  -> atomic queued -> processing claim
  -> postal-mime structure/encoding decode and safe plain-text extraction
  -> the same deterministic forwarded-header parser used by manual capture
  -> email, participant, note, candidate, duplicate, and attachment records
  -> completed + processed | needs_review | duplicate, or a stable failure code
```

Preservation is a separate database write before parsing. A parser failure updates the preserved ingestion with a safe error and does not erase source text. Repeated submissions of the same source checksum resolve to the existing normalized email.

## Database schema

Migration `0011_email_intake_foundation.sql` adds:

- `ei_ingestions` — authoritative submitted source, checksum, size, forwarding envelope, state, and safe failure fields;
- `ei_emails` — derived original-email fields, content hash, deduplication fingerprint, confidence, and duplicate link;
- `ei_participants` — original from/to/cc identities with source and confidence;
- `ei_annotations` — user forwarding notes kept separate from original email content;
- `ei_field_candidates` — parser/manual candidates, confidence, source, and selected state;
- `ei_corrections` — immutable old/new values and optional human reason;
- `ei_processing_jobs` — visible bounded-job ledger for released deterministic stages;
- `ei_collections` and `ei_collection_emails` — schema foundation for the later collection UI.

The Supabase Phase 3 migration additionally adds `ei_attachments`, parser-run provenance on field candidates, database-enforced attachment limits, a service-role-only atomic claim RPC, Vault-authenticated `pg_net` dispatch, and an update trigger that redispatches recovery requeues. `ei_attachments` has RLS enabled and inherits tenant visibility through its parent `ei_emails.user_id`.

Release 0.1's visible application still uses the existing private Sites application and Cloudflare D1. Supabase-normalized Postmark emails are deliberately not visible in Inbox, Search, Review, or Detail until a separate data-source cutover/dual-read decision is implemented.

## Manual capture and correction

Open `/email-intake`, enter the authenticated forwarding sender, keep the clearly marked manual capture recipient, paste the complete forwarded source, and choose **Preserve & parse**. The detail page exposes the note/source split, field candidates, confidence, processing history, IDs, checksum, and protected source download.

Manual corrections currently cover subject, original sender email, and sent date. Each correction inserts an immutable record and a 100%-confidence manual candidate before updating the selected derivative. The raw source is never changed.

## Security notes

- Source and derivative routes inherit the existing private Sites access policy.
- Source download queries by both email ID and the fixed private-workspace tenant ID.
- Download responses use `private, no-store` and `nosniff` headers.
- Email HTML is never rendered; the release uses escaped React text and loads no remote email assets.
- Capture input is schema validated and bounded to 250 KB.
- Server logs include only a safe event and error message, never source content.
- No provider credentials or service-role secrets reach browser code.
- The processor is authenticated by a random Vault-held dispatch secret checked through service-role-only RPC; the project URL is configured through `configure_ei_processor_project_url` and is not hardcoded in migrations.
- Attachment bytes are limited to 25 MiB per file and 50 MiB total per email in both parser preflight and a database trigger. Limit violations leave the immutable raw MIME intact and move the ingestion to `needs_review` with `ATTACHMENT_LIMIT_EXCEEDED`.
- Raw email HTML is never stored as a rendered derivative. HTML-only mail is reduced to plain text with active/hidden elements removed; sanitized HTML rendering remains Phase 4.
- Signed preview URLs, rate limits, and complete authenticated cross-tenant browser tests remain launch requirements.

## Local setup and commands

The standard PMM OS setup applies migration `0011` idempotently.

```bash
npm run db:local:setup
npm run dev
npm run lint
npx tsc --noEmit
npm test
npm run test:integration
node scripts/verify-email-intake-phase-3.mjs
```

The live verification script requires the existing Supabase/Postmark/recovery values in `.env.local`. It creates a temporary inbound token and fixture ingestions, verifies immediate dispatch, MIME/attachment persistence, exact duplicates, atomic claiming, recovery redispatch, correction preservation, and anonymous RLS denial, then removes all temporary rows and objects. The existing project does not define a Playwright script; add Playwright only when the external inbound/authenticated browser path is ready.

## Postmark and Supabase enablement

Do not point a production inbound domain at release 0.1. To enable the next phase:

1. Create Supabase development/staging/production projects and enable Auth and private Storage. `pgvector` and `pgmq` are deferred: durable job insertion is currently a plain RLS'd `ei_processing_jobs` table plus scheduled recovery (see item 8), not the `pgmq` extension; `pgvector` is not needed until the Phase 6 hybrid-retrieval work.
2. Port the normalized schema to PostgreSQL, add tenant-owned foreign keys, RLS, private object paths, and cross-user isolation tests.
3. Create verified forwarding-address and hashed inbound-token issuance/rotation flows.
4. Create a Postmark Server, Inbound Message Stream, inbound domain, and required DNS records.
5. Enable Postmark `RawEmail` inclusion and store a webhook secret only in the Supabase function environment.
6. **Done.** `supabase/functions/postmark-inbound` validates the official payload, requires `RawEmail`, resolves the token plus verified sender, preserves raw MIME and the webhook payload artifact in private Storage with a checksum on each object, enforces idempotency (including self-healing a missing job on a retried delivery), quarantines unverified senders, enqueues a bounded `ei_processing_jobs` row, and only then acknowledges Postmark.
7. **Partially done.** `supabase/functions/email-intake-processor` atomically claims `parse_forwarded_email` jobs, downloads and checksum-verifies preserved MIME, decodes MIME with `postal-mime`, reduces HTML-only mail to safe plain text, calls the same forwarded-header parser as manual capture, persists emails/participants/notes/parser-run candidates, preserves corrections, links exact duplicates, and stores bounded attachments plus metadata. Safe preview HTML, PNG preview, search documents, embeddings, and later derived entities remain separate consumers/phases. Postmark-derived `ei_emails` are not yet read by the UI.
8. **Done.** `supabase/functions/email-intake-recovery` requeues stalled `processing` jobs (or moves them to `dead_letter` once their attempt budget is spent) and gap-heals `preserved` ingestions missing a job, both bounded per invocation. Schedule it with pg_cron + pg_net calling the function URL with the `x-recovery-secret` header (`EI_RECOVERY_SECRET`); it is a recovery net, not the primary processing trigger.
9. Test saved official Postmark fixtures, retries, unknown/disabled tokens, unverified senders, storage failures, malicious HTML, dangerous filenames, file limits, and tenant isolation.

Phase 3 was verified against the linked live project on 4 August 2026 with a fixture-equivalent official Postmark payload. The insert trigger started processing in under one second (468 ms in the final run), created the expected email/participant/candidate/attachment rows, linked an exact duplicate, allowed exactly one winner across concurrent claims, recovered and redispatched a simulated stalled job, preserved a correction during reparse, denied anonymous attachment-row access, and cleaned all temporary verification rows afterward. `email-intake-recovery` itself remains unchanged.

## Known limitations

- Manual paste is the only ingestion path visible in the released UI; the deployed Postmark path writes Supabase records in the background.
- The manual source is stored in D1 text rather than private Supabase Storage.
- The private PMM OS workspace is the current security tenant; there is no app-owned user model.
- Search is transparent substring retrieval, not PostgreSQL FTS plus pgvector hybrid search.
- MIME structure and transfer encodings are decoded by `postal-mime`; forwarded boundary/header recognition remains deterministic and intentionally supports only explicit variants.
- Attachments are preserved but not previewed, rendered, scanned for text, or analyzed.
- Preview is safe plain text; stored sanitized HTML and generated PNG are not enabled.
- Jobs use a durable PostgreSQL ledger with immediate `pg_net` dispatch and scheduled recovery, not `pgmq`; UI retry/dead-letter controls remain Phase 5.

See [Email Intake release notes](email-intake-release-notes.md) for implemented scope, enablement actions, and the complete ordered roadmap.
