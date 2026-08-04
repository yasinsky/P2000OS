# Email Intake

Email Intake is the source-first email evidence module in PMM OS. Release 0.1 provides a private-workspace path for manually preserving forwarded source, deterministically separating a forwarding note from the original email, reviewing uncertain fields, retaining corrections, and searching the result without treating commentary as source language.

## Product boundary

The released module owns:

- manual forwarded-source capture inside the private PMM OS access boundary;
- source checksum, byte count, ingestion state, and protected `.eml` download;
- deterministic forwarding-boundary and header parsing;
- normalized email, participant, annotation, candidate, duplicate, correction, and processing-job records;
- Inbox, Search, Review Queue, Email Detail, Settings, and Release Notes screens;
- transparent keyword retrieval across subject, sender, source body, and user note.

It does not claim Postmark automation, Supabase Auth/PostgreSQL/Storage/Queues, RLS, app-owned multi-tenancy, attachment extraction, generated HTML/PNG artifacts, embeddings, pgvector search, similar-email discovery, organization/theme views, or grounded questions. Those are ordered follow-up phases.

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
drizzle/0011_email_intake_foundation.sql
tests/email-intake.test.ts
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

Release 0.1 uses the existing private Sites application and Cloudflare D1. The PostgreSQL/Supabase tenant adapter and RLS policies are a required next phase before external inbound email is accepted.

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
- App-owned Auth, RLS, signed Storage URLs, webhook verification, rate limits, and cross-tenant tests remain mandatory before Postmark is enabled.

## Local setup and commands

The standard PMM OS setup applies migration `0011` idempotently.

```bash
npm run db:local:setup
npm run dev
npm run lint
npx tsc --noEmit
npm test
npm run test:integration
```

The existing project does not define a Playwright script. Add Playwright only when the external inbound/authenticated browser path is ready; it is not a processing dependency.

## Postmark and Supabase enablement

Do not point a production inbound domain at release 0.1. To enable the next phase:

1. Create Supabase development/staging/production projects and enable Auth, pgvector, Queues/pgmq, and private Storage.
2. Port the normalized schema to PostgreSQL, add tenant-owned foreign keys, RLS, private object paths, and cross-user isolation tests.
3. Create verified forwarding-address and hashed inbound-token issuance/rotation flows.
4. Create a Postmark Server, Inbound Message Stream, inbound domain, and required DNS records.
5. Enable Postmark `RawEmail` inclusion and store a webhook secret only in the Supabase function environment.
6. **Done.** `supabase/functions/postmark-inbound` validates the official payload, requires `RawEmail`, resolves the token plus verified sender, preserves raw MIME and the webhook payload artifact in private Storage with a checksum on each object, enforces idempotency (including self-healing a missing job on a retried delivery), quarantines unverified senders, enqueues a bounded `ei_processing_jobs` row, and only then acknowledges Postmark.
7. Deploy idempotent queue consumers for parse, attachments, safe preview HTML, PNG preview, search documents, embeddings, and derived entities.
8. **Done.** `supabase/functions/email-intake-recovery` requeues stalled `processing` jobs (or moves them to `dead_letter` once their attempt budget is spent) and gap-heals `preserved` ingestions missing a job, both bounded per invocation. Schedule it with pg_cron + pg_net calling the function URL with the `x-recovery-secret` header (`EI_RECOVERY_SECRET`); it is a recovery net, not the primary processing trigger.
9. Test saved official Postmark fixtures, retries, unknown/disabled tokens, unverified senders, storage failures, malicious HTML, dangerous filenames, file limits, and tenant isolation.

## Known limitations

- Manual paste is the only released ingestion path.
- The manual source is stored in D1 text rather than private Supabase Storage.
- The private PMM OS workspace is the current security tenant; there is no app-owned user model.
- Search is transparent substring retrieval, not PostgreSQL FTS plus pgvector hybrid search.
- The parser is deterministic but not a full MIME parser and supports only explicit boundary/header variants.
- Attachments are not ingested in this release.
- Preview is safe plain text; stored sanitized HTML and generated PNG are not enabled.
- Processing is request-owned; there is no durable external queue consumer yet.

See [Email Intake release notes](email-intake-release-notes.md) for implemented scope, enablement actions, and the complete ordered roadmap.
