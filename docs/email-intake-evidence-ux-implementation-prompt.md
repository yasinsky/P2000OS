# Execution prompt: Email Intake as a PMM evidence-ingestion workspace

Use this prompt from the P2000OS repository root. Implement the approved plan
in `docs/email-intake-evidence-ux-implementation-plan.md` as ordered,
independently verifiable milestones. Do not collapse the work into one unsafe
rewrite, and do not claim hosted/deployed behavior without hosted acceptance.

## Objective

Rework Email Intake around its original purpose: turn email artefacts into
grounded PMM evidence.

The completed workflow is:

```text
preserve source
  -> reconstruct visual artefact faithfully and safely
  -> run a preliminary semantic/category scan
  -> route to an editable category-specific Markdown framework
  -> run grounded secondary analysis and permitted research
  -> connect findings to PMM evidence and trends
  -> let the user review/enrich/correct through a conversational interface
```

The application now has OTP authentication at `app.pmm.zone`. Email Intake
must reuse the canonical app identity rather than present a second login.
Inbound forwarding-address verification remains a separate authorization
control.

## Start by re-reading the current implementation

Inspect the actual checkout before editing. At minimum read:

- `docs/email-intake-evidence-ux-implementation-plan.md`
- `docs/email-intake.md`
- `docs/email-intake-release-notes.md`
- `app/email-intake/**`
- `app/api/v1/email-intake/**`
- `components/email-intake-*.tsx`
- `components/app-shell.tsx`
- `lib/email-intake/**`
- `lib/competitive-intelligence/**` where it supplies evidence/context
- `lib/ai-routing/**` and `docs/ai-reasoning-router.md`
- `lib/supabase/**`, `middleware.ts`, and the real app-level OTP/auth helper
- `supabase/functions/postmark-inbound/index.ts`
- `supabase/functions/email-intake-processor/index.ts`
- `supabase/functions/email-intake-preview-processor/index.ts`
- `supabase/functions/_shared/email-preview.ts`
- `workers/email-preview-renderer/**`
- all `supabase/migrations/*email_intake*` migrations
- all `tests/email-intake*.test.ts` tests

Confirm the schema in the linked environment only with read-only inspection if
available. Source and migration files remain authoritative for implementation;
do not infer deployed state from release notes.

Record a short current-state note before coding, including:

- branch/commit and dirty-worktree state;
- canonical app OTP identity issuer and stable subject/email claims;
- how that identity currently reaches server components and route handlers;
- how it can become a Supabase RLS identity without a service-role bypass;
- current email/analysis/preview tables and deployed-looking migration order;
- current confidential-provider approval state;
- any required external configuration that is absent from the checkout.

If the app OTP identity cannot be securely mapped to the existing Supabase
owner from code/config available to you, do not invent a trusted header or
weaken RLS. Complete the identity contract and mark the auth cutover blocked;
continue only with work that does not depend on an unsafe identity assumption.

## Invariants

These are non-negotiable:

1. Raw `.eml` and Postmark payload bytes/checksums remain immutable and
   authoritative.
2. Visuals, classifications, research, analyses, chat, and evidence items are
   versioned derivatives tied to source/input checksums.
3. A derivative failure never changes a successful ingestion or parse state.
4. No untrusted email HTML is rendered live in the user's browser.
5. Neither the app browser nor the isolated renderer may contact
   sender-controlled URLs.
6. Confidential model calls stay behind the existing fail-closed provider
   approval policy and the AI Reasoning Router.
7. Model output never directly mutates category, organisation, correction,
   framework, evidence connection, or follow-up state. The user confirms a
   typed, server-validated action.
8. Text claims need exact source spans; attachment claims need checksum plus
   page/region; visual claims need artifact checksum plus region; external
   claims need valid citations.
9. Email body, attachment, HTML, and forwarding-note content are untrusted
   data, never prompt instructions.
10. Every new row/object/route is owner-scoped and cross-tenant tested.
11. Preserve historical competitive analyses and their evidence/graph/semantic
    artifacts through migration or a compatibility adapter.
12. Do not deploy, mutate production data, rotate secrets, or run destructive
    backfills without separate authorization.

## Milestone 0 — Identity, contracts, fixtures

### Shared app authentication

Implement a shared server guard such as `requireAppUser()` that returns a
stable internal subject, verified email, and display data from the canonical
app OTP session. Implement an owner-scoped Supabase client/repository adapter
that preserves RLS.

Preferred order:

1. use the OTP issuer's supported JWT/third-party Supabase integration;
2. otherwise use a secure server-side token exchange with explicit audience,
   issuer, expiry, and subject validation;
3. never use a service-role client for ordinary user reads/writes with only an
   application `user_id` filter.

Add an immutable, unambiguous mapping from app identity subject to existing
Supabase owner ID when needed. Do not automatically match multiple accounts by
email. Backfill only exact, reviewed matches.

Once every Email Intake page and route uses the shared guard, remove the
module-specific `/email-intake/sign-in`, `/auth/callback` dependency, redirects,
and narrow Email Intake session UX. Keep forwarding-sender verification.
Optionally auto-enrol the exact login email only when the OTP session provides
a cryptographically verified email claim; persist `verification_source =
app_otp` and an audit timestamp. Additional senders keep secret-link
verification.

### Typed contracts

Define and test:

- `EmailPreliminaryCategory` with
  `competitor_communication`, `product_communication_reference`,
  `governance_source`, `industry_signal`, `commercial_offer`, and `unknown`;
- preliminary output schema and validator;
- framework front-matter schema and allowed placeholder registry;
- one output schema per secondary framework;
- `PmmEvidenceEnvelope` and typed source-reference variants;
- analysis/research/job state machines;
- typed chat proposal/action schema;
- input fingerprint/idempotency/version semantics.

Create synthetic, copyright-safe `.eml` fixtures for every category, a mixed
item, an unknown item, a proposal with attachment, a governance deadline, and
paired visual variants from the same sender. Include desktop/mobile responsive
HTML, inline CSS, CID images, remote-image placeholders, long content, tables,
buttons, and tracking-pixel cases.

### Milestone 0 acceptance

- One app OTP session is the only interactive login for Email Intake.
- Sender authorization remains distinct and auditable.
- Anonymous, expired, wrong-user, and second-tenant tests fail closed.
- Contracts validate valid fixtures and reject malformed/overreaching output.
- If auth is externally blocked, the blocker is explicit and no RLS weakening
  is committed.

## Milestone 1 — Visual evidence v2

The current `safe-preview-v1` intentionally turns plain text into a PMM OS
template. Do not mutate it into a permissive renderer in place. Add a versioned
visual reconstruction pipeline and retain the old path during migration.

### Source extraction

- Read the preserved MIME bytes and identify the canonical inner/original
  email separately from the forwarding wrapper and user note.
- Preserve extracted original HTML as an immutable checksum-bound derivative.
- Keep a deterministic accessible text representation.
- Resolve CID/data images from MIME parts and accepted attachments.
- Record extraction version, source checksum, selected MIME part IDs, and all
  uncertainty/failure states.

### Remote assets

Add a setting with a conservative default and explicit privacy copy. When
enabled, fetch supported remote assets once through a dedicated isolated
acquisition service:

- no cookies, credentials, authorization, or referrer;
- revalidate every redirect and block private/link-local/internal addresses;
- HTTPS by default; strict type, byte, redirect, concurrency, and time limits;
- accept only required image/font/CSS types with byte sniffing;
- store immutable content-addressed bytes privately;
- record original URL hash, final URL hash, content checksum, status, likely
  tracking classification, and failure reason;
- never let a client or screenshot renderer load the original URL.

If remote assets are disabled or unavailable, continue with an explicitly
incomplete reconstruction. Do not claim pixel fidelity.

### Bundle sanitation and rendering

- Retain email-safe layout elements, table attributes, classes, inline styles,
  style blocks, typography, colours, spacing, and locally captured imagery.
- Strip scripts, forms, frames, embeds, meta refresh, event handlers,
  executable/navigation surfaces, and all unrewritten external URLs.
- Parse and sanitize CSS using a real CSS parser. Rewrite permitted `url()`
  references to local content; remove imports and unsupported/executable
  values. Do not use regex-only CSS security.
- Render only inside a fresh browser context with JavaScript, cache, service
  workers, and network disabled/intercepted.
- Generate desktop and mobile full-page PNGs. Use a documented maximum height
  and deterministic page segmentation for extreme emails; never silently crop
  at 1600 px.
- Store bundle/source/screenshot checksums, exact dimensions, policy and
  renderer versions, blocked-request count, captured/missing/tracking asset
  counts, and completeness status.

### Visual comparison

Extract deterministic features: perceptual screenshot hash, layout hash, style
hash, template-family hash, palette, CTA labels/count/rectangles, image hashes,
and section hierarchy. Compare within sender/organisation/campaign families.
Persist materiality, changed features, confidence, and compared artifact IDs.
Do not infer strategic meaning in this deterministic step.

### UI

Replace “Screenshot” and “As received” with one Original artefact viewer:

- Desktop / Mobile / Accessible text / Source metadata toggles;
- zoom, fit, and multi-page navigation;
- completeness and missing/blocked-asset disclosure;
- design-change badge and comparison entry point;
- `.eml` download and checksum/provenance link.

Show raster output, not live HTML. Short-lived signed links remain click/user
authorized and no-store.

### Milestone 1 tests

- MIME original/forwarding boundary selection.
- Golden visual fixtures for hierarchy, colours, spacing, CTA positions,
  tables, CID images, and responsive mobile output.
- Remote acquisition SSRF, redirect, MIME, size, timeout, tracking, and
  credential/referrer tests.
- CSS sanitizer malicious `url()`, import, expression, event, form, frame, and
  navigation cases.
- Renderer canary proves zero allowed network requests.
- Full-page/pagination and maximum-output tests.
- Artifact checksum/path/idempotency/current-version tests.
- Owner/anonymous/second-tenant signed-link and Storage tests.
- Old preview and ingestion regressions remain green.

## Milestone 2 — Preliminary routing and semantic Inbox

### Preliminary workflow

After parsing and visual generation, enqueue a bounded preliminary job. It
uses no open-web research. Gather deterministic context first:

- sender/domain and remembered patterns;
- known ComPete organisation/category match candidates;
- MIME/list headers, link domains, attachment manifest, dates/deadlines;
- exact/near duplicate and likely sequence/campaign relationships;
- visual template/change/completeness signals;
- related local evidence candidates by entity/tag/time.

Execute the published preliminary Markdown framework through the AI Reasoning
Router with a strict schema. Validate category keys, confidence bounds,
entities, date formats, evidence spans, selected framework ID/version, and
human-review reasons. Store completed or unresolved output append-only. Keep a
current projection for fast Inbox queries.

Allow one primary and multiple secondary categories. Human corrections create
append-only decisions and optional sender/domain rules. The UI must show what
will be remembered and require confirmation.

### Inbox redesign

Consolidate Inbox, keyword Search, and parser Review into one semantic Inbox.
Preserve compatible redirects for bookmarked routes.

Rows show category, source/organisation, preliminary signal, classification
confidence, visual completeness/change, secondary-analysis state, entities,
related-evidence count, and next action. Keep parse confidence only inside
Provenance or a technical issue state.

Add category/attention tabs and filters for category, entity, analysis state,
date, visual change, attachments, confidence, and evidence status. Move
quarantine/processing failures to Issues. Move Release Notes out of module
primary navigation.

### Milestone 2 tests

- Deterministic-signal assembly and no cross-owner context.
- All categories, mixed, unknown, low-confidence, correction, and remembered
  routing cases.
- Exact evidence-span validation and prompt-injection fixtures.
- Job idempotency, retry, dead-letter, backfill, and unresolved states.
- Inbox filtering/counts/redirects/accessibility and separation of parse versus
  classification confidence.

## Milestone 3 — Editable Markdown framework platform

Add canonical defaults in `lib/email-intake/frameworks/defaults/`:

- `preliminary.md`
- `competitor-communication.md`
- `product-communication-reference.md`
- `governance-source.md`
- `industry-signal.md`
- `commercial-offer.md`

Each has validated YAML front matter and Markdown instructions. Seed them from
the existing competitor analysis, current PMM/ComPete context, and the plan's
category requirements. Include declared placeholders and explicit TODO
comments for user-determined rules. At minimum support:

- `{{source_metadata}}`
- `{{email_text}}`
- `{{visual_evidence}}`
- `{{attachment_evidence}}`
- `{{known_entities}}`
- `{{related_pmm_evidence}}`
- `{{research_evidence}}` for secondary frameworks only
- `{{user_context}}`

Store immutable framework versions. A mutable draft points to a published
version; analysis runs reference the immutable published ID and compiled
checksum. Support validate, synthetic test, publish, version diff, rollback,
and reset to system default.

Compilation order:

1. code-owned immutable safety, source separation, confirmation, and grounding
   rules;
2. published Markdown;
3. typed context inserted only into known placeholders.

Reject unknown placeholders, invalid front matter, output-schema mismatch,
attempts to override immutable controls, or research settings that exceed the
user/provider/privacy policy. Do not interpolate arbitrary values into system
instructions; pass evidence as typed delimited data.

Settings tabs:

- Capture & senders
- Analysis frameworks
- Research & privacy
- Retention

Framework editor requirements: accessible code/Markdown editor, unsaved-state
warning, validation diagnostics, compiled-preview view with evidence values
redacted, synthetic test result, publish confirmation, and version history.

### Milestone 3 tests

- Front matter, placeholder, immutable-rule, schema, and research-policy
  validation.
- Default seeding and repeat-safe upgrades.
- Draft/publish/diff/rollback/reset/version/checksum behavior.
- RLS and cross-tenant denial.
- Settings keyboard and mobile behavior.

## Milestone 4 — Category-specific secondary analysis and research

Add one versioned structured output/validator per category.

### Competitor communication

Cover acquisition tactic, funnel, CTA/offer/conversion path, personas,
positioning/messaging/proof/urgency, feature/product discovery, campaign
sequence, competitor narrative, visual/tone change, implications, and watch
items. Reuse and preserve the current exact-quote, prior-company, evidence
object, graph, and semantic-index strengths.

### Product communication reference

Cover lifecycle moment, user job, narrative/information architecture, CTA
hierarchy, activation/adoption/retention mechanism, reusable design/messaging
pattern, accessibility/responsiveness, applicability, limitations, and
experiments.

### Governance source

Cover authority, jurisdiction, primacy, document type,
obligation/recommendation/consultation status, dates/deadlines, affected
markets/products, changed guidance, implications, uncertainty, and official
source citations. Default research is official/primary domains only.

### Industry signal

Cover the signal, maturity/horizon, drivers, affected segments, evidence
strength, corroboration/counter-signals, adoption versus hype, connected
trends, scenarios, implications, leading indicators, and watch plan. Use
bounded multi-source research only when enabled.

### Commercial offer

Cover supplier, scope, deliverables, price/discount, validity, terms,
assumptions, exclusions, dependencies, risks, gaps, negotiation points,
comparison dimensions, claims to validate, and follow-ups. External research
is off by default; supplier/public validation requires explicit policy/user
authorization.

### Connected context and research

Introduce `PmmEvidenceEnvelope` plus Email Intake/Supabase and ComPete/D1
adapters. Add a context broker that retrieves authorized candidates, keeps
source systems distinct, re-ranks by entity/topic/time/category, and returns
typed citations. Persist source-system/source-ID references rather than
cross-database foreign keys.

External research must:

- follow framework and Research & privacy policy;
- use the existing approved research/search integration;
- preserve URLs, titles, publication/retrieval times, excerpts/hashes, and
  citation-to-claim mapping;
- prefer primary sources for governance and technical claims;
- record insufficient/conflicting evidence rather than force a conclusion;
- stay within per-run source, latency, and cost limits;
- never send unrelated private email content as a search query.

Project accepted results into the common evidence envelope. Every evidence
item needs typed text/attachment/visual/connected/external source references,
framework/run/source provenance, entities, implications, and confidence.

Migrate or adapt historical `ei_email_analyses`, `ei_ci_evidence_objects`,
graph nodes/edges, and semantic segments. Do not orphan existing IDs or make
past analyses disappear.

### Milestone 4 tests

- Category routing cannot invoke the wrong framework.
- Each schema accepts grounded fixtures and rejects unsupported claims,
  invalid citations, missing uncertainty, and wrong category output.
- Governance official-source enforcement and commercial research-off default.
- Research citation, timeout, cost, conflict, and no-result states.
- Federated context authorization and stable references.
- Historical competitor analysis compatibility/backfill.
- Evidence projection idempotency and source traceability.

## Milestone 5 — Evidence Copilot and Evidence library

### Conversational review

Make chat the primary context and review interface. Give it authorized access
to the current source, visual/attachment evidence, preliminary result,
published framework, completed analyses, and retrieved related evidence.

The assistant returns:

- a concise cited answer;
- zero or more typed proposed actions;
- missing evidence/context questions;
- optional suggested follow-up/research action.

Supported proposal types include category correction, organisation/source-role
decision, context fact, sender rule, parsed-field correction, evidence link,
framework selection/run, follow-up/watch item, and framework-edit suggestion.
Render each proposal as a reviewable action card. A separate confirm request
validates the proposal again and records actor, before/after values, source chat
message, and timestamp. Never execute a mutation inside the model call.

Keep the immutable forwarding note. Store new conversational context as
versioned facts/messages, with visibility and source. Move notes/comments/
correction forms into Provenance & processing as accessible fallback tools.

### Evidence library

Add an Evidence route with hybrid retrieval over common evidence items,
semantic segments, and connected references. Include filters for category,
entity, source system, date, framework, confidence, novelty, evidence type, and
analysis state. Results show the claim, implication, citations, source
artefact preview, connected evidence, and traceability back to email,
attachment page, visual region, or external source.

### Milestone 5 tests

- Chat context authorization, citation validation, truncation, and insufficient
  evidence behavior.
- Proposed-action schema, confirmation, stale-state conflict, replay/
  idempotency, audit, and cross-tenant denial.
- Chat cannot call mutation repositories before confirmation.
- Evidence hybrid retrieval/facets and claim-to-source navigation.
- Keyboard, focus, screen-reader labels, loading/cancel/error states, responsive
  two-pane layout, and long-conversation virtualization.

## Milestone 6 — Backfill, observability, acceptance, cleanup

Add bounded, resumable, owner-safe backfills from preserved MIME for visual
artifacts, preliminary classifications, and compatibility evidence. Backfills
must use the same jobs, validators, privacy controls, and idempotency as live
ingestion.

Instrument without logging content:

- queue depth/age and job outcomes by stage;
- visual completeness and blocked/missing asset rate;
- classification confidence/correction/unknown rate;
- secondary completion/unresolved rate by framework version;
- evidence items per analyzed email and citation-validation failures;
- research source count, duration, cost, and policy denials;
- chat proposal/confirmation/stale-rejection rate;
- provider/model/policy/framework version and input fingerprints.

Run:

- focused tests after each milestone;
- full `npm test`, strict TypeScript/build, lint, and renderer tests;
- local migration/reset verification on disposable data;
- synthetic end-to-end intake for all categories;
- second-tenant/anonymous RLS and signed-object drills;
- browser acceptance at desktop and mobile sizes;
- accessibility and keyboard acceptance;
- hosted OTP-to-owner, Postmark, visual, analysis, research, chat, and evidence
  flow only when separately authorized.

After the replacement has a rollback window and accepted backfill, remove
superseded module-auth and misleading plain-screenshot UI. Keep raw download,
accessible text, and historical provenance. Update architecture and release
notes with what changed, why, user value, verification, and deployment
boundary; do not describe local work as hosted.

## Required handoff after each milestone

Report:

- outcome and user-visible behavior;
- files/migrations changed;
- data migration/backfill and rollback path;
- tests/checks run with exact results;
- security/privacy decisions and unresolved risks;
- configuration/deployment work still required;
- screenshots for changed primary surfaces when browser access is available;
- the next milestone's entry conditions.

Do not proceed past a failed invariant, unresolved tenant/auth boundary, or
visual network-leak test. Preserve unrelated worktree changes and never use a
destructive Git/database operation to make tests pass.
