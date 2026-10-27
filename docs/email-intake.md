# Email Intake

Email Intake is an optional capture channel into **Dataset -> Files**. Settings -> Email capture configures the capture address, verified senders and recipient-specific guide delivery. Preserved arrivals are inspected and explicitly imported; manual preparation/review is deterministic, and optional AI title assistance is a separate disclosed action.

**Documentation status (26 October 2026):** the [Files pipeline and single sign-in](#files-pipeline-and-single-sign-in-current) section is the current application contract. Phase 1-4 product/UI descriptions below are retained architecture history, not available Inbox/Search/Review/Detail/chat features. The [delivery summary](ui-ux-implementation-summary-2026-10-26.md) reconciles A01-A14; current production deployment is not asserted.

## Historical Phase 1-4 product boundary

The released module owns:

- Postmark capture through each owner's personalized inbound address and verified forwarding senders;
- source checksum, byte count, ingestion state, and protected `.eml` download;
- deterministic forwarding-boundary and header parsing;
- normalized email, participant, annotation, candidate, duplicate, correction, and processing-job records;
- Inbox, Search, Review Queue, Email Detail, Settings, and Release Notes screens;
- transparent keyword retrieval across subject, sender, source body, and user note.

The deployed Phase 2/3/4 backend owns Postmark preservation, Supabase Auth/PostgreSQL/private Storage, RLS, personalized capture-handle resolution, verified-sender quarantine, immediate `pg_net` parse/preview dispatch, stalled-job recovery, MIME decoding, attachment type allowlisting and blocked-file audit metadata, parser candidates, exact-duplicate links, versioned sanitized HTML, and exact 1200 × 1600 PNG artifacts through an isolated renderer. The analysis pipeline adds append-only evidence-object, graph-node, graph-edge, and pgvector semantic-segment records. Analysis and embeddings both use the confidential-data approval boundary. Organization dashboards, cross-portfolio graph exploration, and hybrid retrieval UI remain follow-on product surfaces.

## Historical single-user identity decision (superseded)

The original August decision retained a Supabase cookie session and deferred the bridge. Current code instead requires the Access-to-Supabase bridge for capture reads/settings, preserving `auth.uid()` RLS with a short-lived mapped-owner token; it has no separate Supabase sign-in or cookie fallback. Disabled, unenrolled or unavailable bridge states are explicit, not empty account defaults. This is a source contract, not evidence that any environment is enrolled/configured or a multi-user rollout is accepted. See the [historical readiness gate and current-source notice](email-intake-identity-bridge-beta-readiness.md).

## Repository tree

```text
app/email-intake/
  settings/page.tsx
  verify-address/route.ts
  release-notes/page.tsx
app/api/v1/email-intake/
  settings/{handle,addresses,guide-email,vcard}/route.ts
components/
  email-intake-settings-actions.tsx
lib/email-intake/
  supabase-repository.ts   (read-only: listEmails, getEmail, getRawSource, getShellStatus)
  lifecycle-emails.ts
  types.ts
lib/supabase/email-intake.ts
supabase/functions/
  _shared/capture-address.ts
  _shared/forwarded-parser.ts
  _shared/email-preview.ts
  _shared/mime-parser.ts
  email-intake-processor/index.ts
  email-intake-preview-processor/index.ts
  email-intake-recovery/index.ts
  postmark-inbound/index.ts
supabase/migrations/
  20260804140000_email_intake_capture_handles_and_attachment_policy.sql
  20260804120000_email_intake_phase_3_structured_parsing.sql
  20260804121000_configure_email_intake_processor_url.sql
  20260804130000_email_intake_phase_4_safe_previews.sql
  20260804133000_email_intake_phase_4_preview_job_uniqueness.sql
  20260804205000_allow_missing_email_field_candidates.sql
  20260804212000_email_intake_owner_corrections.sql
  20260806120000_email_competitive_intelligence.sql
workers/email-preview-renderer/
  src/index.ts
  wrangler.jsonc
drizzle/0011_email_intake_foundation.sql
tests/email-intake.test.ts
tests/email-intake-mime.test.ts
tests/email-intake-preview.test.ts
scripts/verify-email-intake-phase-3.mjs
scripts/verify-email-intake-phase-4.mjs
scripts/verify-email-intake-personalized-address.mjs
```

## Processing state

```text
Legacy internal manual-capture API (not exposed in the current UI)
  -> validate bounded input
  -> SHA-256 source checksum
  -> insert preserved ingestion and complete submitted source
  -> deterministic forwarded-email parser
  -> email, participant, note, and candidate records
  -> exact fingerprint check
  -> completed processing-job ledger
  -> processed | needs_review | duplicate

Postmark inbound
  -> resolve an active lowercase capture handle from {handle}.{suffix}@{capture-domain}
  -> quarantine mail from senders the owner has not explicitly verified
  -> immutable raw MIME + payload preservation in private Storage
  -> durable parse_forwarded_email job insert
  -> immediate pg_net dispatch (recovery requeues remain a safety net)
  -> atomic queued -> processing claim
  -> postal-mime structure/encoding decode and safe plain-text extraction
  -> the same deterministic forwarded-header parser used by manual capture
  -> byte-sniff attachment allowlist: PDF, PNG, JPEG, GIF, WEBP, and plain UTF-8 text
  -> accepted attachment bytes + metadata; rejected attachment metadata only
  -> email, participant, note, candidate, duplicate, attachment, and blocked-attachment records
  -> completed + processed | needs_review | duplicate, or a stable failure code
  -> separate durable generate_email_preview job
  -> strict canonical-field HTML sanitization + post-policy invariant scan
  -> immutable private HTML artifact with version, checksum, and byte size
  -> authenticated isolated Cloudflare Browser Run render with all requests blocked
  -> validated exact 1200 × 1600 PNG artifact with checksum and byte size
  -> completed preview generation, or preview-only retry/failure/dead-letter state
```

Preservation is a separate database write before parsing. A parser failure updates the preserved ingestion with a safe error and does not erase source text. Repeated submissions of the same source checksum resolve to the existing normalized email. Preview generation begins only after normalized parsing data and attachments are persisted. Preview failure never changes a successful ingestion or `ei_emails.parsing_status`.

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

Migration `20260806120000_email_competitive_intelligence.sql` adds append-only `ei_ci_evidence_objects`, `ei_ci_graph_nodes`, `ei_ci_graph_edges`, and `ei_ci_semantic_segments`. Each artifact is tied to a versioned analysis, email, and owner. Tenant-consistency triggers and RLS prevent cross-owner projection. Semantic records separate entire email, executive brief, positioning, pain points, themes, campaign, products, partnerships, market beliefs, and feature signals; approved OpenAI embedding profiles store 1536-dimension vectors, while unavailable or unapproved embedding routes retain an explicit unresolved reason.

Migration `20260804140000_email_intake_capture_handles_and_attachment_policy.sql` replaces hashed inbound tokens with `ei_capture_handles`, a single active handle per user, a database-authoritative reserved-name table, signup auto-assignment/backfill, and the authenticated `set_ei_capture_handle` RPC. A changed handle retires immediately. The same migration adds `ei_blocked_attachments`, which stores only rejected-file metadata and is owner-selectable through the parent email; clients have no write policy. The linked non-production migration backfilled both existing users and removed the legacy `ei_inbound_tokens` table/RPC without changing the existing normalized email record.

The Phase 4 migration adds `ei_preview_generations` and `ei_preview_artifacts`. A generation is unique by email, generation version, and stable source snapshot checksum. Artifact rows are immutable after insertion and record exact content type, tenant-scoped content-addressed Storage path, lowercase SHA-256 checksum, byte size, and PNG dimensions. Database constraints and triggers enforce parent/email/user consistency, HTML/PNG size/type rules, 1200 × 1600 PNG dimensions, and tenant path ownership. Both tables have owner-only select RLS and no client write policies. An active-job partial unique index permits at most one queued/processing preview job per email.

Migration `20260804205000_allow_missing_email_field_candidates.sql` permits a parser candidate to represent a genuinely missing field with a null JSON value. Migration `20260804212000_email_intake_owner_corrections.sql` adds an authenticated, owner-scoped atomic correction RPC that records immutable history, selects a manual candidate, and updates only the chosen derivative field.

The visible application uses `SupabaseEmailIntakeRepository` for Inbox, Search, Review, Detail, source download, corrections, and navigation counts. Queries run through the request-scoped authenticated Supabase client and RLS. The earlier D1 repository and manual capture API remain only as legacy implementation paths and are not exposed by the current Email Intake screens.

Email Detail treats link evidence as a separately recoverable section. Its
repository projection is checked against the Supabase migration history in CI,
and a link-query failure renders an inline unavailable state without failing
the preserved email, company match, review workspace, or provenance. The
section is visible in the primary triage flow rather than hidden inside the
provenance drawer. Wrapped destinations can be checked explicitly; content
pages can then be captured as evidence. The bounded resolver follows ordinary
HTTP redirects plus explicit refresh/JavaScript intermediary pages such as
HubSpot's e3t wrapper, stops safely at recognized social/utility destinations,
and preserves only useful UTM campaign context for review. LinkedIn company,
profile, and post destinations are categorized as social. Company confirmation
also re-resolves a saved Supabase suggestion against the current Market Signals
catalogue before capture and returns structured failures when no safe mapping
exists. These outbound actions remain
user-triggered and keep their existing authorization and usage-event boundary.
Cost Lab migration `0017_link_resolution_cost_mapping.sql` registers the
first-party resolver, its stable model identifier, and the verified zero-cost
rate used by those page events; `db/seed.sql` carries the same reference data
for local repair and development.

Migration `20260924100000_email_intake_user_feedback_events.sql` adds the
append-only, owner-scoped `ei_user_feedback_events` ledger — one row per user
correction (company match confirmed/rejected, not-a-company, corrected field,
link dismissed/restored, link category changed, analyst comment) — and
`ei_sender_link_rules`, the confirmed per-sender link rules derived from it.
The ledger has select/insert policies only and is never updated; rules are
fully owner-managed so any learned behaviour can be removed. Rules are applied
in two places: the resolver skips the outbound fetch for a link a rule already
answers, and Email Detail overlays the rule's dismissal for display without
rewriting stored evidence, with an explicit per-link restore taking precedence.
A rule is only created by confirming a suggestion, which appears once the same
link signature has been dismissed in three separate emails from that sender;
observation alone never changes behaviour.

## Triage ordering and linked copies

Inbox and Issues are ordered by a priority score computed at read time in
`lib/email-intake/triage-priority.ts`. The score is a sum of fixed weights over
named signals — confirmed match, suggested match, a sender resembling a tracked
company, pricing/offer/launch wording matched on whole words, captured
`content`/`social` links, recency, an unidentified sender, and below-threshold
parse confidence — minus demotions for a routine send carrying no new signal
and for a copy of an email already preserved. Each contributing signal is
returned with the score and the top three are rendered as chips on the row, so
the order is always attributable. The score is not clamped: a demoted row must
be able to sort below a row with no signals at all. Nothing here calls a model.

The same module derives one suggested action per row and the reason for it.
Applying it uses the existing per-email routes, so a suggestion never has a
privileged path: confirming writes evidence and a feedback event exactly as the
detail page does, and marking a sender as not-a-company creates the same
remembered pattern.

`lib/email-intake/near-duplicate.ts` links copies of the same message.
Bodies are normalized (quote prefixes, URLs, addresses and digits removed),
converted to word shingles, and compared with Jaccard similarity above a fixed
threshold. Comparison is blocked by normalized sender or subject so this is not
an all-pairs scan, and messages too short to shingle are skipped rather than
guessed at. Exact links already recorded by the processor in
`ei_emails.duplicate_of_email_id` stay authoritative and are merged into the
same groups. The canonical member is the best-parsed copy — parsing status
first, then confidence, then arrival — because a later forward that parsed
cleanly is the more useful record. Copies are linked and collapsed, never
deleted, and remain individually openable. None of this is persisted: it is
recomputed from rows the list query already returns, so there is no stored
grouping to go stale.

`POST /api/v1/email-intake/triage/bulk` applies one of four actions —
`confirm_matches`, `archive`, `unarchive`, `revert_matches` — to at most 50
owner-scoped emails, returning a per-email result and the exact inverse action
for undo. Reverting a confirmation returns the email to `suggested`; evidence
already captured stays in the company's Evidence Library, which the UI states
in the undo toast.

## Inbound capture and correction

Open `/email-intake/settings`, copy the personalized address, and forward from a verified sender. Postmark preserves the raw MIME before the processor derives an email record. Inbox and Review then expose the note/source split, field candidates, confidence, processing history, IDs, checksum, duplicate linkage, and protected source download.

Manual corrections currently cover subject, original sender email, and sent date. Each correction inserts an immutable record and a 100%-confidence manual candidate before updating the selected derivative. The raw source is never changed.

## Security notes

- Source and derivative routes require the Supabase session in addition to any hosting access policy.
- Source download verifies the owner through RLS before reading the tenant-scoped private Storage object.
- Download responses use `private, no-store` and `nosniff` headers.
- The visible UI renders safe derived plain text and loads no remote email assets.
- Postmark capture enforces the configured raw-message and attachment limits before acknowledgement.
- Server logs include only a safe event and error message, never source content.
- No provider credentials or service-role secrets reach browser code.
- Competitive email analysis, semantic embeddings, and chat are always marked `confidential`. The AI router's
  `email-intake` module policy permits them only on provider profiles backed by
  an explicit retention-mode attestation and approval reference. Unapproved and
  partially configured providers are excluded from both primary and fallback
  execution; if none remain, the feature returns unresolved without transmitting
  email content. See [AI Reasoning Router](ai-reasoning-router.md#confidential-provider-approval).
- Capture handles are identifiers, not secrets. The security boundary is the unchanged verified-sender check: unverified senders are quarantined and never enqueue parsing work.
- The displayed address uses `POSTMARK_CAPTURE_DOMAIN` (falling back to `POSTMARK_INBOUND_DOMAIN` and then `inbound.pmm.zone`) plus `POSTMARK_CAPTURE_SUFFIX` (default `hi`). Using `pmm.zone` at the root is not enabled by this migration and requires a separately verified Postmark Inbound Message Stream, webhook/raw-email setting, and DNS/MX change.
- The processor is authenticated by a random Vault-held dispatch secret checked through service-role-only RPC; the project URL is configured through `configure_ei_processor_project_url` and is not hardcoded in migrations.
- Attachment bytes are limited to 25 MiB per accepted file and 50 MiB total per email in both parser preflight and a database trigger. Before Storage, bytes are sniffed against an allowlist for PDF, PNG, JPEG, GIF, WEBP, and printable UTF-8 plain text. ZIP/OOXML, generic octet streams, executables, and shebang scripts are skipped; only filename/type/size/reason metadata is recorded in `ei_blocked_attachments`, and the rest of the email continues. Office/OOXML inspection and malware/antivirus scanning inside an allowed type remain out of scope.
- Unsanitized MIME HTML is never persisted, uploaded, rendered, returned, or logged. Phase 4 composes the preview from escaped canonical sender/subject/date/body fields after forwarding-note separation, then runs a pinned maintained sanitizer and an independent parsed-DOM invariant scan.
- The stored document has one application-owned stylesheet bound by an exact CSP SHA-256 and denies scripts, images, media, fonts, connections, objects, frames, forms, and base URLs. Email-provided links remain visible text only; all image/tracking/remote/CID/data surfaces are omitted.
- The dedicated renderer accepts HTML bytes rather than a URL, requires a separately rotated secret, disables JavaScript/cache, uses a fresh context, aborts every request, and captures only a fixed 1200 × 1600 viewport at device scale 1.
- The signed-link route authenticates with the request-scoped Supabase session, rechecks current source freshness and object checksum/size, relies on both table and Storage RLS, and mints a non-cacheable 60-second capability only after authorization.

## Local setup and commands

The standard PMM OS setup applies migration `0011` idempotently.

```bash
npm run db:local:setup
npm run dev
npm run lint
npx tsc --noEmit
npm test
npm run test:email-preview-renderer
npm run test:integration
node scripts/verify-email-intake-phase-3.mjs
node scripts/verify-email-intake-phase-4.mjs
node scripts/verify-email-intake-personalized-address.mjs
```

The Phase 3 live script verifies immediate parsing dispatch, MIME/attachment persistence, exact duplicates, atomic claiming, recovery redispatch, correction preservation, and anonymous RLS denial. The Phase 4 live script additionally creates temporary tenant users/data, verifies paired artifact rows and bytes, checks the stored CSP/policy and exact PNG dimensions, proves changed source creates a second immutable generation, races the preview claim, exercises partial/stalled preview recovery without changing parsing status, proves direct renderer request interception with a remote canary, checks owner/anonymous/second-tenant Storage and table access, verifies short-lived signed URLs including expiry, and removes temporary users, rows, objects, and handles. The personalized-address drill verifies signup assignment, reserved-name rejection, immediate handle retirement, old-address rejection, accepted PDF persistence, rejected script audit metadata, successful processing of the remaining email, and cleanup. Authenticated browser acceptance verifies owner-scoped Supabase counts, Review records, duplicate filtering, Detail provenance, both verified real senders, and the correction form.

## Phase 4 deployment

1. Apply `20260804130000_email_intake_phase_4_safe_previews.sql` and `20260804133000_email_intake_phase_4_preview_job_uniqueness.sql` to the linked non-production Supabase project. They create the preview Vault dispatch secret, reuse the existing Vault project URL, and retain parse-job uniqueness while allowing new preview jobs for changed sources.
2. Deploy `email-intake-processor`, `email-intake-preview-processor`, and `email-intake-recovery` with JWT verification disabled only for the internally authenticated function endpoints. Their application-level secrets remain mandatory.
3. Deploy `workers/email-preview-renderer/wrangler.jsonc` as its own Cloudflare Worker with the Browser Run binding. Do not add that binding to the main PMM OS/Sites Worker.
4. Generate one random renderer secret. Store it as Cloudflare `RENDERER_SHARED_SECRET` and Supabase `EI_PREVIEW_RENDERER_SECRET`; store the Worker URL as Supabase `EMAIL_PREVIEW_RENDERER_URL`.
5. Supply the renderer URL/secret through the verification process environment, or ignored `.env.local`, only when running the Phase 4 live verification script. Never commit or expose them to browser code.
6. Run the full local checks, renderer tests, Phase 2/3 live regressions, and `node scripts/verify-email-intake-phase-4.mjs`. Do not mark the phase deployed if the Browser Run binding or live drill is unavailable.

**Linked non-production status:** steps 1–6 are complete. The renderer is deployed at `https://pmm-email-preview-renderer.p2000os-yasinsky.workers.dev` with preview URLs disabled and a separately rotated secret. The Phase 3/4 migrations and functions are deployed. The Phase 3 regression and extended Phase 4 drill passed with zero temporary rows remaining. The local authenticated application now reads the linked Supabase email ledger; wiring the stored HTML/PNG preview controls into Detail remains separate.

## Postmark and Supabase enablement

Do not point a production inbound domain at this deployment until the launch-readiness controls are complete. To enable the next phase:

1. Create Supabase development/staging/production projects and enable Auth, private Storage, and `pgvector`. Durable job insertion remains a plain RLS'd `ei_processing_jobs` table plus scheduled recovery rather than `pgmq`.
2. Port the normalized schema to PostgreSQL, add tenant-owned foreign keys, RLS, private object paths, and cross-user isolation tests.
3. **Done and live-verified in the linked non-production project.** Create verified forwarding-address and personalized capture-handle assignment/change flows. Handles are guessable by design; verified-sender quarantine is the security boundary.
4. **Done without a DNS change.** The existing Postmark Server, Inbound Message Stream, and `inbound.pmm.zone` capture domain route mail to the configured webhook.
5. **Done.** Postmark RawEmail inclusion and the inbound webhook are enabled; the webhook secret remains only in the Supabase function environment.
6. **Done and live-verified at the Edge Function boundary.** `supabase/functions/postmark-inbound` validates the official payload, requires `RawEmail`, resolves the active handle plus verified sender, preserves raw MIME and the webhook payload artifact in private Storage with a checksum on each object, enforces idempotency (including self-healing a missing job on a retried delivery), quarantines unverified senders, enqueues a bounded `ei_processing_jobs` row, and only then acknowledges Postmark.
7. **Done and visible in the authenticated local UI.** `email-intake-processor` atomically claims parse jobs, checksum-verifies preserved MIME, decodes MIME with `postal-mime`, calls the deterministic forwarded parser, preserves corrections/attachments, and links exact duplicates. Inbox, Search, Review, and Detail read these owner-scoped Supabase records.
8. **Done and live-verified for the linked non-production Phase 4 backend.** The parser enqueues a separate preview job after success. The preview processor generates strict versioned HTML, calls the isolated renderer, validates exact PNG bytes, persists paired immutable artifacts, and records preview-only failure/retry state. Changed sources produce new generations, and recovery redispatches partial/stalled/due work and gap-heals eligible missing generations without doing preview work itself.
9. **Done for deployed Phase 3 and extended for Phase 4.** `email-intake-recovery` remains bounded and is a recovery net, not a worker. Schedule it with pg_cron + pg_net and `EI_RECOVERY_SECRET`.
10. **Supabase UI cutover accepted locally.** Authenticated browser QA shows four real Gmail forwards in Review, the real CtrlPrint forward as an exact duplicate, owner provenance on both Detail records, 9 preserved emails, and 7 review records.

Phase 3 was regression-verified against the linked live project after the personalized-address rollout on 4 August 2026. The insert trigger started parsing in 469 ms, created the expected email/participant/candidate/attachment rows, linked an exact duplicate, allowed exactly one winner across concurrent claims, recovered and redispatched a simulated stalled job, preserved a correction during reparse, denied anonymous attachment-row access, and cleaned all temporary rows. The personalized-address drill separately proved signup assignment, handle change/retirement, old-address rejection, and one accepted plus one blocked attachment without failing ingestion. The earlier Phase 4 drill measured 687 ms preview dispatch, verified two checksum/size-bound artifacts, exact 1200 × 1600 output, zero allowed renderer network requests, changed-source regeneration, one atomic claim winner, partial/stalled recovery, owner-only expiring links, cross-tenant/anonymous denial, preserved parsing success, and zero temporary rows.

## Known limitations

- The visible capture path is Postmark forwarding; the legacy manual D1 capture API is not exposed in the UI.
- Authentication and row ownership use Supabase Auth/RLS; organization/workspace sharing is not implemented.
- Search is transparent substring retrieval, not PostgreSQL FTS plus pgvector hybrid search.
- MIME structure and transfer encodings are decoded by `postal-mime`; forwarded boundary/header recognition remains deterministic and intentionally supports only explicit variants.
- Accepted attachments are preserved but not previewed, rendered, scanned for text, or analyzed. Office/OOXML files remain rejected because ZIP-container inspection is not implemented, and no malware/antivirus engine scans allowed PDFs/images/text.
- Detail renders the safe derived plain text from Supabase. Stored sanitized HTML and PNG artifacts are still not wired into the visible Detail controls.
- Jobs use a durable PostgreSQL ledger with immediate `pg_net` dispatch and scheduled recovery, not `pgmq`; UI retry/dead-letter controls remain Phase 5.

See [Email Intake release notes](email-intake-release-notes.md) for implemented scope, enablement actions, and the complete ordered roadmap.

## Files pipeline and single sign-in (current)

> The sections above describe the original Phase 1-4 design. The Inbox, Review, search, triage, corrections, AI analysis/chat UI and the manual-capture API (`/api/v1/email-intake/captures`) are retired and their app-side code is removed. Only the settings pages, the capture-address and verification routes, and the read-only Supabase repository above remain. Supabase tables and migrations for analyses, chat and sender patterns are untouched.

- Dataset -> Files is the one pipeline. **Import captured emails** first previews counts/candidates without writes, then explicitly confirms import of eligible items. Deterministic parsing uses `capturePlainText`; evidence IDs derive from company/email, preserving idempotency. Unmatched/duplicate items enter an inspectable review/dismiss queue rather than becoming accepted evidence silently.
- The capture address and Postmark inbound remain as an optional way in; triage, confidence/review UI and AI reading of forwarded emails were retired.
- Sign-in is Cloudflare Access only. `lib/supabase/server.ts#getSupabaseSession` mints a short-lived Supabase JWT per request from the Access identity (`EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED=true`, `SUPABASE_BRIDGE_JWT_TTL_SECONDS`). There is no Supabase sign-in page, callback or session cookie. Requires the bridge migration and `SUPABASE_BRIDGE_SIGNING_JWK` / `SUPABASE_BRIDGE_SECRET_KEY` secrets in the Worker.

### Review queue, dismiss and archive (Files)

- Import returns unmatched/likely-duplicate emails as drafts. **Review manually** and conversion do not call AI. Queue progress and preparation status are inspectable; optional **AI title assistance** discloses its input/provider/tier/ceiling, then requires application of the proposed title. Failure/rejection preserves the current title/source; original filenames/assets remain distinct from the document title. Text ready does not imply completed intelligence.
- **Dismiss = archive.** `ci_evidence_archive` (migration `0023_evidence_archive.sql`) records it, so evidence rows stay immutable. Archived evidence is excluded from lists, counts, statements, insights, regulators, analysis and persona attachment. Archive view: restore, or delete permanently (only possible from the archive; blocked when other versions or company-profile facts depend on the file). Dismissed captured emails that never became evidence are remembered in `ci_dismissed_imports`.
- Evidence-side API for reuse by other entities: `archiveEvidence`, `restoreEvidence`, `deleteArchivedEvidence` on the CI repository; `POST /files/{id}/archive {action}` and `DELETE /files/{id}`.

### Recoverable capture settings and guides (A12)

Alias, sender and guide-history reads fail independently into visible unavailable/retry sections. Missing data does not unlock duplicate setup. Verification resends announce destination/expiry/next steps, or correctly explain automatic verification without a send.

Guide delivery uses the recipient-specific `ei_guide_deliveries` ledger, atomic service-role reservations and attempt-guarded finalization. Confirmed failures are retryable; accepted recipients are skipped and newly verified recipients remain eligible. **Submitted** means provider accepted, not inbox-delivered. Unknown/abandoned outcomes and conservative legacy claims require operator reconciliation before resending. First-upload/review-ratio nudges are unchanged.

Migration `20261026210000_email_intake_guide_delivery.sql` is a rollout prerequisite. The user reported successful SQL execution; its environment/application was not independently verified. See [operator recovery and migration coordination](../README.md#settings-and-guide-delivery-recovery) and [A12 evidence](ui-ux-audit-2026-10-26.md#a12-validation-and-behavior). No new email was sent during the audit implementation.
