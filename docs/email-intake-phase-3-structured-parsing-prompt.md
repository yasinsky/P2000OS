# Implementation prompt: Email Intake Phase 3 — Structured parsing

This prompt turns "Phase 3 · Structured parsing" from
`docs/email-intake-release-notes.md` and the "Deploy idempotent queue
consumers" step in `docs/email-intake.md` into an implementation instruction
for the current P2000OS repository. Phase 2 (reliable Postmark ingestion,
preservation, idempotency, quarantine, enqueue, and stalled-job recovery) is
complete and must not be broken.

## Current state to verify before editing

Do not assume the summary below is still accurate — re-read the actual files
and re-query the actual Supabase project before writing any code.

- `supabase/functions/postmark-inbound/index.ts` — preserves raw MIME and the
  webhook payload to private Storage (`raw-emails`, `processing-artifacts`
  buckets), writes one `ei_ingestions` row per delivery, and enqueues one
  `ei_processing_jobs` row (`job_type = 'parse_forwarded_email'`, `status =
  'queued'`) per ingestion.
- `supabase/functions/email-intake-recovery/index.ts` — a scheduled (`pg_cron`,
  every 5 minutes) safety net that requeues stalled `processing` jobs and
  gap-heals `preserved` ingestions with no job. It is **not** a processing
  trigger and must stay that way.
- `supabase/migrations/20260804082453_ei_core_schema.sql` — defines
  `ei_ingestions`, `ei_emails`, `ei_participants`, `ei_annotations`,
  `ei_field_candidates`, `ei_corrections`, `ei_processing_jobs`,
  `ei_collections`/`ei_collection_emails`, all RLS-enabled with `select`
  policies scoped to `auth.uid()`. There is **no `ei_attachments` table yet**.
- `supabase/migrations/20260804082454_ei_storage_buckets.sql` — provisions
  `raw-emails`, `attachments`, `email-previews`, and `processing-artifacts`
  buckets (all private). The `attachments` and `email-previews` buckets exist
  but nothing writes to them yet.
- `lib/email-intake/parser.ts`, `lib/email-intake/types.ts`,
  `lib/email-intake/repository.ts`, `lib/email-intake/service.ts` — the
  **existing D1/manual-capture path**. `parser.ts` is a deterministic
  forwarded-boundary/header parser that operates on **plain-text forwarded
  source already extracted from an email body**. It does not parse raw MIME,
  multipart structure, encodings, or attachments, and it is not itself
  MIME-aware. `app/email-intake/page.tsx` and the rest of the Inbox/Search/
  Review UI read exclusively from this D1 repository today — none of it reads
  `ei_ingestions`/`ei_emails` from Supabase yet.
- `tests/email-intake.test.ts` — covers the D1 parser only. There is no
  automated test coverage for the Supabase Edge Functions (Deno runtime, not
  reached by `npm test`).
- Query the live project directly (row security, policies, extensions,
  existing job/ingestion rows) rather than trusting any cached summary of it.

## Approved decisions

These resolve ambiguity in the roadmap wording and are requirements, not
optional suggestions.

1. **Processing runs as a new Edge Function, not inside `postmark-inbound` or
   `email-intake-recovery`.** Name it `email-intake-processor`. It claims and
   processes `ei_processing_jobs` rows; it does not preserve or quarantine
   (that stays `postmark-inbound`'s job) and it does not requeue stalled work
   (that stays `email-intake-recovery`'s job).
2. **Trigger it immediately, not only by polling.** Add a Postgres trigger on
   `ei_processing_jobs` insert that calls `net.http_post` (same `pg_net`
   pattern already used for the recovery cron) to invoke
   `email-intake-processor` for low-latency processing. `email-intake-recovery`
   remains the bounded safety net for anything the trigger call fails to
   deliver or that dies mid-run — do not remove or weaken it.
3. **Job claiming must be atomic and concurrency-safe.** Claim a job with a
   single `update ei_processing_jobs set status = 'processing', started_at =
   now(), attempts = attempts + 1 where id = $1 and status = 'queued' returning
   *` (or an equivalent `for update skip locked` select-then-update). If zero
   rows are returned, another invocation already claimed it — exit cleanly.
   Never process a job whose claim didn't succeed.
4. **Add a real MIME parser for the Postmark path.** The existing
   `lib/email-intake/parser.ts` forwarded-boundary logic is for
   already-extracted plain text and must be preserved unchanged for the
   manual-capture path. Add a separate MIME-structure parser (headers,
   multipart/alternative, multipart/mixed, base64/quoted-printable decoding)
   that runs first on the raw `.eml` from Postmark, extracts the primary
   `text/plain` (or converts `text/html` to safe plain text — never render or
   store raw untrusted HTML in this phase) body and attachment parts, and then
   feeds the extracted plain-text body into the existing deterministic
   forwarded-header parser so the note/original-body split stays consistent
   between the manual and Postmark paths. Use a maintained MIME-parsing
   library available as a Deno `npm:` import (e.g. `postal-mime`) rather than
   hand-rolling multipart/boundary/encoding parsing; keep the boundary/header
   detection in `parser.ts` deterministic and dependency-free as it is today.
5. **Attachments are preserved, not analyzed.** Add an `ei_attachments` table
   and store attachment bytes in the existing `attachments` Storage bucket,
   each with a checksum, declared/detected content type, byte size, and a
   bounded per-file and per-email size limit (pick and document explicit
   limits, e.g. 25 MB/file and 50 MB total, rejecting the email into
   `needs_review` rather than silently truncating if exceeded). Do not
   generate previews, thumbnails, or extracted text from attachments in this
   phase — that is Phase 4.
6. **Duplicate detection reuses the existing fields.** `ei_emails` already has
   `deduplication_fingerprint` and `duplicate_of_email_id`. Compute the
   fingerprint the same way the D1 path does (see `lib/email-intake/parser.ts`
   and `lib/email-intake/service.ts` for the existing algorithm) and link
   exact duplicates without deleting the new `ei_ingestions`/`ei_emails` rows.
   Possible (non-exact) duplicate review is Phase 3's schema foundation only —
   the review UI for it is out of scope here (Phase 5).
7. **Corrections must survive re-runs.** If a job is retried or an email is
   re-parsed, existing `ei_corrections` rows and any `ei_field_candidates` row
   with `is_selected = true` that resulted from a correction must not be
   silently overwritten by fresh parser output. Re-running the parser inserts
   new candidate rows; it must not flip `is_selected` away from a
   correction-derived candidate without an explicit new correction.
8. **Failure taxonomy mirrors Phase 2's conventions.** Reuse
   `ei_processing_jobs.failure_code` / `failure_message_safe` with specific,
   stable codes (e.g. `MIME_PARSE_FAILED`, `ATTACHMENT_LIMIT_EXCEEDED`,
   `STORAGE_UPLOAD_FAILED`, `UNSUPPORTED_ENCODING`) instead of a single generic
   code, so the eventual Phase 5 retry/dead-letter UI has something
   actionable to show.
9. **No UI wiring in this phase unless trivial.** The Inbox/Search/Review UI
   moving from the D1 repository to the Supabase tables is a larger, separate
   decision (data-source cutover, dual-read, or migration) that this prompt
   does not resolve. Implement the consumer and schema only; leave a clear
   note in `docs/email-intake.md` that ingested-via-Postmark emails are now
   parsed into `ei_emails` but not yet visible in any UI.

## Non-negotiable behavior

- Preserve every Phase 2 guarantee: raw MIME and webhook payloads stay
  immutable and checksummed; `postmark-inbound` and `email-intake-recovery`
  behavior and their existing tests/manual verification must not regress.
- RLS stays enabled on every table this phase touches or adds; the new
  `ei_attachments` table needs the same `select`-scoped-to-`auth.uid()`
  (via its parent `ei_emails.user_id`) policy pattern as `ei_field_candidates`.
- The processor uses the service-role client server-side only, exactly like
  `postmark-inbound`; no service-role key or provider credential reaches
  browser code.
- Never render untrusted email HTML. Extract plain text only in this phase;
  sanitized HTML rendering is explicitly Phase 4.
- Every mutation is idempotent under retry: reprocessing the same job or
  ingestion must not create duplicate `ei_emails`, `ei_participants`,
  `ei_attachments`, or `ei_field_candidates` rows.
- Structured JSON console logging with safe event/failure codes only — never
  log source content, attachment bytes, or full parsed bodies.
- Add focused tests wherever the runtime supports it (the MIME-parsing logic
  and duplicate-fingerprint logic should be plain TypeScript/Deno functions
  testable in isolation, similar in spirit to the existing
  `tests/email-intake.test.ts` coverage of `parser.ts`).

## Scope

1. **Migration**: add `ei_attachments` (id, email_id, user_id, filename,
   content_type, byte_size, checksum, storage bucket/path, created_at), its
   indexes, RLS, and a `select` policy. Add the insert trigger + `pg_net` call
   on `ei_processing_jobs` for immediate dispatch, following the exact pattern
   already used for the `email-intake-recovery` cron job (reuse the Vault
   secret pattern for any shared-secret header the trigger needs).
2. **`supabase/functions/email-intake-processor/index.ts`**: claim a queued
   `parse_forwarded_email` job, download the raw `.eml`, run the new
   MIME-structure parser, feed the extracted plain-text body through the
   existing forwarded-header parser logic (port or share code with
   `lib/email-intake/parser.ts` — do not fork silently divergent logic), write
   `ei_emails`/`ei_participants`/`ei_annotations`/`ei_field_candidates`, upload
   attachments to Storage and write `ei_attachments`, compute the duplicate
   fingerprint, and mark the job `completed` and the ingestion `processed` /
   `needs_review` / `duplicate` / `failed` per the existing `ei_ingestions`
   status values already defined in the schema.
3. **Tests**: add Postmark-realistic raw-MIME fixtures (plain text, HTML-only,
   multipart/alternative, multipart/mixed with an attachment, base64 and
   quoted-printable encodings, an oversized attachment, and a malformed/
   truncated MIME message) and unit-test the new MIME-structure parser and the
   duplicate-fingerprint/correction-preservation logic deterministically.
4. **Docs**: update `docs/email-intake.md` step 7 of the enablement checklist
   from pending to done (or partially done, matching whatever subset actually
   ships) using the same `**Done.**` convention already used for steps 6 and
   8, and update `docs/email-intake-release-notes.md` / the release-notes
   page's Phase 3 entry and "Derived media" boundary badge accordingly. Do not
   mark anything done that wasn't actually built and verified against the live
   project.

## Verification before declaring this done

- Run `npm test`, `npx tsc --noEmit`, and `npm run lint` and confirm no
  regressions beyond the pre-existing, already-accepted Deno/`npm:`-import
  type errors under `supabase/functions/`.
- Deploy both changed/new Edge Functions and the new migration to the actual
  Supabase project, then push a real or fixture-equivalent Postmark payload
  through `postmark-inbound` and confirm: a job is enqueued, the insert
  trigger fires `email-intake-processor` without waiting for the 5-minute
  recovery cron, `ei_emails`/`ei_participants`/`ei_attachments` rows are
  created correctly, and the `ei_ingestions` row reaches a terminal status.
- Confirm `email-intake-recovery` still correctly recovers a job if
  `email-intake-processor` is made to fail mid-run (simulate this rather than
  assuming it still works after the schema/trigger changes).
