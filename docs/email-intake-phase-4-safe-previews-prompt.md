# Implementation prompt: Email Intake Phase 4 — Safe previews

Implement **Phase 4 · Safe previews** for the Email Intake module in the
current P2000OS repository:

> Generate strict sanitized HTML, block tracking and remote assets, add
> authorized signed links, render the fixed-size PNG record behind an isolated
> renderer, and persist generation version, checksum, and byte size.

Phase 2 reliable ingestion and Phase 3 structured parsing are deployed and
live-verified. Preserve those guarantees. This phase adds versioned,
non-authoritative derivatives of a preserved email; it must not turn preview
generation into a prerequisite for source preservation or normalized parsing.

## Outcome

For every eligible Supabase-backed `ei_emails` row, produce two private,
traceable artifacts in the existing `email-previews` Storage bucket:

1. a complete sanitized HTML preview of the already-separated original email;
2. an exact **1200 × 1600 pixel PNG** record generated from that HTML.

Both artifacts must be linked to one preview generation, carry their exact
SHA-256 checksum and byte size, and be retrievable only through a short-lived
signed URL minted after the requesting Supabase user is authorized. The PNG is
a fixed-size visual record and may crop long content; the sanitized HTML and
preserved raw `.eml` remain the complete derivative and authoritative source,
respectively.

## Current state to verify before editing

Do not assume this summary remains accurate. Re-read the files, inspect the
current worktree, query the linked Supabase project, and check the deployed
function configuration before writing code or migrations.

- `supabase/functions/email-intake-processor/index.ts` atomically claims
  `parse_forwarded_email` jobs, verifies and decodes preserved MIME, runs the
  shared forwarded parser, persists normalized records and attachments, and
  completes the parse job.
- `supabase/functions/_shared/mime-parser.ts` uses `postal-mime`. It currently
  returns safe plain text and attachments; decoded HTML is deliberately not
  returned or persisted.
- `supabase/functions/_shared/forwarded-parser.ts` separates the forwarding
  note from the original message using plain text. That separation is a core
  product guarantee.
- `supabase/functions/email-intake-recovery/index.ts` requeues any stalled
  processing job and gap-heals preserved ingestions missing a parse job. It is
  a bounded recovery net, not a worker.
- `supabase/migrations/20260804082454_ei_storage_buckets.sql` already creates a
  private `email-previews` bucket and a tenant-path `select` policy. Nothing
  writes preview objects yet.
- `supabase/migrations/20260804120000_email_intake_phase_3_structured_parsing.sql`
  contains the atomic parse claim, Vault-authenticated `pg_net` dispatch, and
  insert/requeue triggers. The existing claim RPC accepts only
  `parse_forwarded_email`.
- `lib/supabase/server.ts` creates a request-scoped Supabase client from the
  signed-in user's session and is subject to RLS. Use it for signed-link
  authorization.
- `lib/supabase/service-role.ts` is server-only and bypasses RLS. Do not use it
  in the browser and do not use it merely to avoid writing a correct user/RLS
  authorization path.
- `app/email-intake/emails/[emailId]/page.tsx` still reads the original D1
  repository and renders escaped plain text. Supabase/Postmark emails are not
  yet visible in Inbox, Search, Review, or Detail. Do not silently turn this
  phase into the unresolved full data-source cutover.
- `tests/email-intake-mime.test.ts` and
  `scripts/verify-email-intake-phase-3.mjs` show the current unit and live
  verification conventions.
- Confirm the current Cloudflare Browser Run/Browser Rendering API and
  Puppeteer compatibility before pinning dependencies. Do not assume an API
  shape from memory.

## Approved architecture and product decisions

These decisions resolve Phase 4 ambiguity and are requirements.

### 1. Preview generation is a separate durable job

Add `job_type = 'generate_email_preview'` and process it in a new Supabase Edge
Function named `email-intake-preview-processor`. Do not render inside
`postmark-inbound`, the Phase 3 parse transaction, the Next.js request path, or
`email-intake-recovery`.

The Phase 3 processor enqueues a preview job only after the normalized email,
participants, annotations, candidates, duplicate link, and attachments have
been persisted. A preview failure updates only its preview job/generation; it
must never change a successful ingestion or `ei_emails.parsing_status` to
`failed` or roll back parsing.

Add a separate atomic claim RPC and separate Vault-held dispatch secret for the
preview processor. Add `pg_net` insert and requeue dispatch triggers for the
new job type. Keep the existing parse dispatcher and parse secret working
unchanged.

Extend the recovery function narrowly and with its existing batch limits:

- stalled `generate_email_preview` jobs must redispatch when requeued;
- eligible emails missing the current generation may receive one gap-healing
  preview job;
- recovery still does no parsing, sanitizing, Storage upload, or rendering.

Prevent an enqueue storm with a database-enforced rule allowing at most one
queued/processing preview job per email. Repeated parse delivery, concurrent
dispatch, or recovery must converge safely.

Classify failures before changing job state. A bounded transient renderer,
network-to-renderer, or Storage failure may requeue the same job with capped
backoff while `attempts < max_attempts`; sanitizer-policy violations, invalid
inputs, and artifact conflicts are terminal. Exhausted transient work becomes
`dead_letter`. Gap healing must not continually create replacement jobs for a
failed/dead-letter generation with the same source checksum and generation
version; only a changed source/version or a later explicitly authorized retry
may do that.

### 2. The preview represents the original email, never the user's note

Build the safe document from the canonical, already-separated fields on
`ei_emails`: sender name/address, subject, sent date, and `body_text`. Escape
every value before composing markup and run the result through the sanitizer
anyway as defense in depth.

Do **not** render the entire decoded forwarded-body HTML: it can mix the user's
forwarding note and forwarded headers into the original-email record. Phase 4
is a safe evidence preview, not a pixel-faithful reconstruction of the sender's
email client.

It is acceptable to extend `parseMimeMessage` so decoded HTML is available
only in memory for future or tested formatting extraction, but Phase 4 must
fall back to canonical `body_text` unless a deterministic extractor proves
that it selected only the original body and its normalized text agrees with
the canonical body. Never persist, log, upload, or render unsanitized MIME
HTML.

### 3. Sanitization uses a maintained parser with a strict allowlist

Add a small, maintained HTML sanitizer that works in both the Deno Edge
runtime and the Node test runner; pin its exact version. Do not implement
security sanitization with regular expressions or a hand-written tag stripper.

The allowed content tags are limited to:

`p`, `br`, `div`, `span`, `strong`, `em`, `b`, `i`, `u`, `s`, `blockquote`,
`pre`, `code`, `ul`, `ol`, `li`, `h1`–`h6`, `table`, `thead`, `tbody`, `tfoot`,
`tr`, `th`, and `td`.

Allow no attributes by default. If table fidelity requires `colspan` or
`rowspan`, accept only bounded positive integers. If directionality is kept,
accept only `dir="ltr|rtl|auto"`. No email-provided `class`, `id`, `style`,
`title`, ARIA, namespace, data, or URI-bearing attribute is allowed.

Remove rather than rewrite all executable, navigational, embedded, or loading
surfaces, including:

- `script`, `style`, `link`, `base`, `meta`, `noscript`, `template`;
- `iframe`, `frame`, `frameset`, `object`, `embed`, `portal`;
- `form`, `input`, `button`, `select`, `textarea`, and form actions;
- `img`, `picture`, `source`, `video`, `audio`, `track`, `canvas`, SVG, MathML;
- anchors and all `href`, `src`, `srcset`, `poster`, `background`, `ping`,
  `action`, `formaction`, `xlink:href`, event-handler, `data-*`, and `style`
  attributes;
- CSS `url()`, `@import`, remote fonts, protocol-relative URLs, refreshes, and
  `http:`, `https:`, `javascript:`, `data:`, `blob:`, `file:`, or custom-scheme
  fetch/navigation opportunities.

Preserve the visible text of links, but make it inert. Do not proxy, fetch,
cache, or resolve remote images. Do not allow even a one-pixel tracker. CID and
data-URI images are also omitted in this phase; attachment previews remain out
of scope.

After sanitization, parse the output again and enforce an invariant scanner
that rejects the artifact if any disallowed element, URI-bearing attribute,
inline style, or unexpected stylesheet exists. A failed invariant is
`PREVIEW_SANITIZER_POLICY_VIOLATION`, not a best-effort warning.

### 4. The document shell is application-owned and deterministic

Wrap the sanitized body fragment in a complete UTF-8 HTML document generated
by application code. The document contains:

- escaped canonical From, Sent, and Subject fields;
- a clear “Sanitized preview” label and a statement that remote content is
  blocked;
- the sanitized original body;
- a fixed application-owned stylesheet using only bundled/system fonts;
- no current time, random ID, signed URL, environment-specific hostname,
  animation, transition, or network dependency.

Add a CSP `<meta http-equiv>` suitable for direct viewing from a signed Storage
URL. It must include at least:

```text
default-src 'none'; script-src 'none'; img-src 'none'; media-src 'none';
font-src 'none'; connect-src 'none'; object-src 'none'; frame-src 'none';
form-action 'none'; base-uri 'none'
```

Permit only the one application-owned stylesheet, preferably by including its
exact CSP SHA-256 hash in `style-src`. Do not use `style-src 'unsafe-inline'`
for email-provided markup, and do not allow a second style element or style
attribute.

Serialize identically for identical inputs: UTF-8, `\n` line endings, stable
field order, stable whitespace, and no locale-dependent formatting. Define the
pure generation policy in one shared module and test its exact bytes.

### 5. Rendering happens in a dedicated isolated Cloudflare worker

Create a separate Cloudflare Browser Run (formerly Browser Rendering) worker,
for example under `workers/email-preview-renderer/`. Do not add the browser
binding to the main PMM OS/Sites worker and do not run Chromium in a Supabase
Edge Function or a Next.js request.

The renderer contract is intentionally narrow:

- accept authenticated `POST` requests only;
- accept bounded sanitized HTML plus its expected SHA-256 and generation
  version; never accept a URL to navigate to;
- reject bodies larger than **2 MiB** before launching a browser;
- accept only the one configured generation version and fixed dimensions;
- use a fresh browser page/context, disable JavaScript, clear/avoid cookies and
  storage, disable cache, and close the page/browser in `finally`;
- enable request interception and abort **every** network request. Load the
  supplied document through `page.setContent`/an equivalent in-memory method,
  not through a public or signed URL;
- set viewport **1200 × 1600**, device scale factor `1`, light color scheme,
  reduced motion, and deterministic system-font CSS;
- capture PNG with `fullPage: false` so the returned file is exactly 1200 ×
  1600 pixels;
- enforce a short timeout and a maximum **8 MiB** PNG response;
- return only `image/png` bytes plus bounded renderer-version metadata;
- never log request HTML, rendered text, image bytes, secrets, or signed URLs.

Authenticate the Supabase preview processor to the renderer with a dedicated
random secret stored only in Supabase function secrets and Cloudflare worker
secrets. Compare it safely, rotate it independently, and return the same
minimal unauthorized response for missing/incorrect credentials.

The preview processor must validate the response before Storage upload:

- status and `content-type`;
- PNG signature;
- IHDR width and height exactly 1200 and 1600;
- byte limit;
- locally computed SHA-256.

If the Browser Run binding is unavailable in the deployment, report that as a
deployment blocker. Do not silently fall back to a local browser, client-side
screenshot, arbitrary third-party URL renderer, or unisolated HTML execution.

### 6. Artifacts are private, immutable, paired, and versioned

Add a migration with two RLS-enabled tables.

`ei_preview_generations` records one logical generation:

- `id`, `email_id`, `user_id`;
- `generation_version` (start with a constant such as `safe-preview-v1`);
- `source_content_checksum` (SHA-256 of a stable, length-safe encoding of the
  source checksum plus the exact canonical fields included in the preview);
- `status` (`processing`, `partial`, `completed`, `failed`);
- `renderer_version` (nullable until a render succeeds);
- fixed `width_px = 1200` and `height_px = 1600`;
- stable safe failure code/message, `started_at`, `completed_at`, `created_at`,
  and `updated_at`;
- a uniqueness constraint that makes one generation version + source snapshot
  converge under retry.

`ei_preview_artifacts` records the exact stored objects:

- `id`, `preview_generation_id`, `email_id`, `user_id`;
- `artifact_type` restricted to `sanitized_html` or `record_png`;
- exact content type (`text/html; charset=utf-8` or `image/png`);
- `storage_bucket` fixed to `email-previews` and `storage_path`;
- lowercase 64-character SHA-256 `checksum`;
- non-negative `byte_size`, bounded to 2 MiB for HTML and 8 MiB for PNG;
- `created_at`;
- uniqueness for one artifact type per generation and for each Storage path.

Add database checks/triggers for type, size, tenant consistency, dimensions,
and parent ownership rather than trusting Edge Function input alone. RLS grants
authenticated users `select` only when the parent email belongs to
`auth.uid()`. There are no client insert/update/delete policies; generation is
service-role-only.

Use immutable, tenant-scoped, content-addressed paths such as:

```text
{user_id}/{email_id}/{generation_version}/{source_content_checksum}/sanitized-{html_checksum}.html
{user_id}/{email_id}/{generation_version}/{source_content_checksum}/record-{png_checksum}.png
```

Never overwrite a different object at an existing path. On retry, verify and
reuse a matching row/object. Treat a checksum or size disagreement as
`PREVIEW_ARTIFACT_CONFLICT`. A Storage upload that succeeds before a database
write must be recoverable idempotently on the next attempt.

The shared `generation_version` must change whenever the sanitizer allowlist,
document template/CSS, source projection, renderer dimensions/device scale,
font policy, or other byte-affecting rule changes. Persist the actual renderer
runtime/deployment version separately for auditability.

### 7. Signed links are minted only after user authorization

Add a route such as:

```text
POST /api/v1/email-intake/emails/{emailId}/previews/{artifactType}/signed-link
```

Use `createSupabaseServerClient()` and `auth.getUser()`. Return `401` without a
user. Query the email, current preview generation, and requested artifact
through the user's RLS-scoped client. Recompute the current source snapshot
checksum and refuse to serve a stale generation. Return the same `404` for a
missing artifact, an invalid email/artifact relationship, and a cross-tenant
ID.

Only after those checks, call Storage `createSignedUrl` through the same
user-session client so the existing `storage.objects` `select` policy is also
enforced. Use a hard-coded **60-second** TTL. Return the URL, artifact type,
checksum, byte size, generation version, and `expiresAt` with
`Cache-Control: private, no-store` and `Pragma: no-cache`.

Do not:

- expose a public bucket or public object URL;
- accept a user-provided Storage path;
- use service role to skip the caller's RLS check;
- generate signed links during server rendering or prefetch;
- persist, cache, put into analytics, or log a signed URL;
- return Storage metadata for another tenant;
- issue a link for a partial/stale generation or an artifact whose recorded
  checksum/size no longer matches the object.

When the HTML is eventually embedded in the detail UI, request its link only
after an explicit user action and render it in an `<iframe sandbox="">` with
no allowances and a restrictive parent `referrerPolicy`. The stored CSP and
sanitizer remain mandatory; iframe sandboxing is an additional boundary.

### 8. Do not disguise the D1/Supabase UI boundary

Do not replatform Inbox, Search, Review, corrections, or source download in
this phase. The current D1 detail page must continue using its escaped
plain-text preview and must not make a signed-link call for a D1-only ID.

It is fine to add a reusable safe-preview UI component and the signed-link API
contract, but render that component only when the detail data source explicitly
identifies a Supabase-backed email with a current completed preview. If that
condition cannot be reached without a broader dual-read/cutover, leave the
component unwired and document the boundary. Do not add fake preview metadata,
sample artifacts, or a broken button to the released page.

## Required implementation scope

### A. Migration and dispatch

Add a Phase 4 migration that:

1. creates `ei_preview_generations` and `ei_preview_artifacts` with foreign
   keys, constraints, indexes, timestamps, and RLS;
2. adds the preview-job active uniqueness guard;
3. creates service-role-only enqueue and atomic-claim RPCs;
4. creates and verifies a dedicated Vault preview-dispatch secret;
5. dispatches preview job inserts and recovery requeues to
   `email-intake-preview-processor` without changing parse-job routing;
6. never hardcodes a deployment-specific Supabase project URL;
7. keeps durable job insertion successful if `pg_net` dispatch itself fails.

Use the current migration's Vault and `pg_net` conventions. Make every new
security-definer function set an explicit safe `search_path`, revoke it from
`public`/`anon`/`authenticated`, and grant only the minimum required role.

### B. Shared preview policy

Add a shared, pure module (for example
`supabase/functions/_shared/email-preview.ts`) containing:

- `SAFE_EMAIL_PREVIEW_GENERATION_VERSION`;
- fixed dimensions and byte limits;
- stable source-snapshot serialization and hashing;
- escaping, sanitization configuration, invariant validation, and document
  composition;
- exact HTML byte serialization;
- PNG signature/IHDR validation helpers;
- types usable by the Edge Function and Node tests.

Keep provider calls, Storage clients, environment reads, and logging out of
this module.

### C. Preview processor

Add `supabase/functions/email-intake-preview-processor/index.ts` that:

1. accepts the internally dispatched job ID and verifies the preview secret;
2. atomically claims only a queued `generate_email_preview` job;
3. loads the job's email/ingestion through service role and checks all IDs and
   tenant ownership agree;
4. computes the current source snapshot checksum;
5. creates/reuses the logical preview generation;
6. generates, validates, hashes, and immutably uploads the HTML artifact;
7. invokes the isolated renderer with the exact HTML bytes/checksum;
8. validates, hashes, and immutably uploads the PNG artifact;
9. persists both artifact rows and marks the generation/job completed;
10. detects an input change before completion and enqueues a fresh job rather
    than marking a stale generation current;
11. records a stable preview-only failure without changing the parsed email or
    ingestion terminal state.

Use structured JSON logs containing IDs, attempt, generation version, sizes,
checksums when safe, renderer version, status, and stable codes only. Never log
email fields, bodies, generated HTML, Storage signed URLs, PNG bytes, secrets,
or raw provider errors.

### D. Isolated renderer worker

Add the dedicated Cloudflare worker, its scoped configuration, binding, secret
contract, unit tests, and deployment notes. Keep it independently deployable
from the main PMM OS site. Expose no general-purpose browsing or screenshot
API.

### E. Authorized signed-link route

Implement the request-scoped authenticated route described above with strict
artifact-type validation, RLS lookup, freshness check, 60-second signed URL,
privacy headers, and safe error responses.

### F. Tests and fixtures

Add `tests/email-intake-preview.test.ts` and focused fixtures covering at
least:

- deterministic HTML bytes and source snapshot checksum;
- forwarding note excluded while original body and canonical headers remain;
- plain-text messages, HTML-only MIME, Unicode, malformed markup, empty body,
  long lines, tables, blockquotes, and nested lists;
- scripts, event handlers, iframes, forms, meta refresh, base tags, anchors,
  images, `srcset`, tracking pixels, SVG/MathML, CSS imports/URLs, remote fonts,
  `javascript:`, protocol-relative, `data:`, `blob:`, and malformed/mutation-XSS
  payloads;
- post-sanitize invariant rejection if a forbidden surface survives;
- the CSP stylesheet hash matching the exact generated stylesheet;
- no forwarding note or unsanitized raw MIME HTML persisted or logged;
- HTML and PNG byte limits without silent truncation;
- PNG signature and exact IHDR dimensions;
- renderer authentication, method/content-type/body limits, JavaScript off,
  fresh context, timeout, and zero allowed network requests;
- concurrent enqueue/claim behavior and idempotent partial-upload recovery;
- stable artifact paths, generation-version invalidation, and conflict
  detection;
- preview failure leaving successful parse/ingestion states unchanged;
- signed-link `401`, same-shape cross-tenant/missing `404`, current-artifact
  success, stale-generation denial, 60-second expiry, and no-store headers;
- anonymous denial against both new tables and the private Storage objects.

Use a fake renderer for deterministic processor unit tests. Also run one real
isolated-renderer integration test whose request interception records zero
outbound requests even when the input contains a deliberate remote canary URL.

### G. Live verification

Add `scripts/verify-email-intake-phase-4.mjs`, following the Phase 3 cleanup
discipline. Against a non-production linked project it must:

1. create temporary tenant-owned ingestion/email data through the supported
   path;
2. prove preview enqueue and immediate dispatch;
3. prove one atomic claim under concurrency;
4. verify the HTML and 1200 × 1600 PNG objects and database rows;
5. download both objects and recompute their checksums and byte sizes;
6. parse the stored HTML to prove the strict policy and CSP;
7. verify the PNG signature and IHDR dimensions;
8. exercise a renderer failure, stalled-job recovery, and successful retry
   without changing the email's parsing status;
9. sign in as the owner and prove both signed-link flows;
10. prove anonymous and second-tenant link/object/table access fails;
11. prove an expired link fails;
12. remove every temporary row, object, user, and test secret/canary resource.

Do not claim production readiness from mocked tests alone.

### H. Documentation and release state

After implementation and verification, update:

- `docs/email-intake.md` processing flow, schema, security notes, commands,
  enablement checklist, and limitations;
- `docs/email-intake-release-notes.md`;
- `app/email-intake/release-notes/page.tsx` Phase 4 and Derived media entries;
- `README.md` statements that currently say preview artifacts are not enabled;
- deployment instructions for Supabase secrets, Vault dispatch, and the
  dedicated Cloudflare renderer.

Mark only the backend/artifact/link scope actually deployed and verified as
done. Continue to state that the visible Inbox/Search/Review/Detail application
uses D1 until the separate Supabase UI data-source decision is implemented.

## Stable preview failure taxonomy

Use specific bounded codes in `ei_processing_jobs` and
`ei_preview_generations`, including at least:

- `PREVIEW_JOB_LOAD_FAILED`
- `PREVIEW_EMAIL_LOAD_FAILED`
- `PREVIEW_INPUT_STALE`
- `PREVIEW_SANITIZATION_FAILED`
- `PREVIEW_SANITIZER_POLICY_VIOLATION`
- `PREVIEW_HTML_LIMIT_EXCEEDED`
- `PREVIEW_HTML_UPLOAD_FAILED`
- `PREVIEW_RENDERER_UNAVAILABLE`
- `PREVIEW_RENDERER_REJECTED`
- `PREVIEW_RENDERER_TIMEOUT`
- `PREVIEW_PNG_INVALID`
- `PREVIEW_PNG_LIMIT_EXCEEDED`
- `PREVIEW_PNG_UPLOAD_FAILED`
- `PREVIEW_ARTIFACT_CONFLICT`
- `PREVIEW_PERSISTENCE_FAILED`

Safe messages must be useful to an eventual Phase 5 retry/dead-letter UI but
must contain no source content, HTML fragment, remote URL, Storage path from an
untrusted source, credential, or provider response body.

## Non-negotiable behavior

- Raw MIME and Postmark payload objects remain immutable and authoritative.
- No unsanitized email HTML is persisted, uploaded, rendered, returned, or
  logged at any point.
- Sanitizer success alone is insufficient: the document policy scanner, CSP,
  renderer request blocking, JavaScript disablement, and sandboxed eventual UI
  are independent defenses.
- Preview generation performs no outbound fetch based on email content.
- Preview failure cannot fail or downgrade ingestion/parsing.
- Every retry and concurrent invocation is idempotent and tenant-consistent.
- Every new table has RLS enabled and tested; every bucket remains private.
- Service-role and renderer secrets remain server-side only.
- Signed links are short-lived capabilities: authorize before minting, never
  log/persist/cache them, and never derive their Storage path from request
  input.
- HTML is the complete safe derivative; PNG is a labeled fixed-size record,
  not a substitute for the raw source or full HTML.
- Do not add tracking, analytics, remote fonts, remote CSS, or remote images to
  the application-owned preview shell.

## Out of scope

- Full D1-to-Supabase Inbox/Search/Review/Detail cutover or dual-read design.
- Attachment thumbnails, file rendering, OCR, antivirus scanning, or text
  extraction.
- Remote-image proxying, “load images” controls, link reputation checks, or
  live URL previews.
- Possible-duplicate decisions and the Phase 5 retry/dead-letter UI.
- Search documents, embeddings, pgvector, FTS, themes, organizations, and
  grounded answers.
- Retention/account deletion automation beyond ensuring new preview rows and
  objects are reachable by the later cleanup design.

## Verification before declaring Phase 4 done

Run and record:

```bash
npm test
npx tsc --noEmit
npm run lint
npm run build
```

Also run the renderer worker's unit/integration tests, local Supabase migration
reset if available, Edge Function checks/serve flow, and
`node scripts/verify-email-intake-phase-4.mjs` against the linked non-production
project.

Deploy the migration, `email-intake-preview-processor`, and the isolated
renderer; configure their secrets; then repeat the live drill. Confirm Phase 2
inbound and Phase 3 parsing/recovery verification still pass.

Phase 4 is complete only when the deployed system proves all of the following:

- the same parsed email converges to one current version/source generation;
- the HTML contains only approved static content and triggers zero remote
  requests;
- the PNG is valid, exactly 1200 × 1600, and generated in the isolated worker;
- downloaded object bytes match the stored checksum and size;
- owner-only, short-lived signed links work and cross-tenant access does not;
- a preview failure/retry never damages the preserved source or parsed email;
- release notes describe the actual backend/UI boundary without overclaiming.

## Primary implementation references

- Supabase private Storage assets and signed URLs:
  <https://supabase.com/docs/guides/storage/serving/downloads>
- Supabase private bucket access control:
  <https://supabase.com/docs/guides/storage/buckets/fundamentals>
- Cloudflare Browser Run custom HTML/screenshot options:
  <https://developers.cloudflare.com/browser-run/quick-actions/snapshot>
- Cloudflare Browser Run Puppeteer control:
  <https://developers.cloudflare.com/browser-run/cdp/puppeteer>
