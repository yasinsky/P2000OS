# Email Intake 0.2 — Source-first review intelligence

Updated 24 September 2026. The source-first foundation was first released on 3 August 2026.

**Current-source notice (26 October 2026):** the standalone Inbox/Search/Review/Detail/chat application described by historical entries is retired. Capture settings and Dataset Files import/review are current; A12 settings/guide recovery is documented below. See [current architecture](email-intake.md#files-pipeline-and-single-sign-in-current), [A01-A14 summary](ui-ux-implementation-summary-2026-10-26.md) and [Notion-ready draft](notion-ui-ux-update-2026-10-26.md). This notice does not establish a new deployment.

Backend Phase 2 reliable ingestion, Phase 3 structured parsing, the candidate nullability hotfix, and the owner-scoped Supabase UI cutover were deployed or locally accepted on 4 August 2026. The local authenticated application now shows the records written by the live Postmark pipeline.

## Release-note rule

Every new release-note entry must keep three explicit dimensions together:

1. **What changed** — the observable implementation, schema, runtime, or product behavior.
2. **Why it was done** — the problem, risk, ambiguity, or operating constraint the change addresses.
3. **Goal and user value** — the product goal advanced and the concrete value delivered to a PMM OS user.

Verification and release boundaries remain separate: locally verified work is not described as hosted, and a backend capability is not described as visible until its authenticated browser flow is accepted.

## Local, not deployed · 26 October 2026 · Recoverable capture settings and guides (A12)

### What changed

- Settings distinguishes failed alias/sender/history reads from first-run setup and offers retry without changing saved configuration.
- Guide delivery is recorded per recipient, with atomic reservation and confirmed-failure retries that skip accepted recipients. Newly verified recipients remain eligible. Submitted means accepted by Postmark, not confirmed inbox delivery.
- Unknown provider outcomes and legacy account-wide claims are never blindly resent. Administrator reconciliation is required before retrying them.
- Verification resends announce destination, expiry and next steps; automatic verification is not described as an email send.

### Why it was done

Failed reads previously looked like an unconfigured account, and a failed guide send could be permanently labelled already sent. Account-wide claims also skipped addresses verified later.

### Goal and user value

Users can recover known failures without recreating capture settings or duplicating email submissions, while seeing which recipient still needs attention.

Requires Supabase migration `20261026210000_email_intake_guide_delivery.sql` before deployment. The user subsequently reported successful SQL execution; its target/application was not independently verified. No linked-backend migration was performed by the assistant and no real email was sent. See [operator recovery](../README.md#settings-and-guide-delivery-recovery) and [A12 validation](./ui-ux-audit-2026-10-26.md#a12-validation-and-behavior). First-upload/review-ratio nudges are unchanged.

## Prepared 24 September 2026 · A ranked triage queue with explained order, bulk actions and linked copies

### What changed

- The Inbox and the Issues list are no longer sorted by arrival date. Both are
  ordered by a deterministic priority score built from named signals: a
  confirmed or suggested company match, a new sender whose domain or display
  name resembles a tracked company, pricing/offer/launch wording, the presence
  of captured `content` or `social` links, and recency. Routine sends with no
  new signal and copies of an email already preserved are demoted. The top
  three reasons for a row's position are shown on the row itself, so the order
  can always be explained and never depends on a model.
- Each row now carries one suggested action with its reason: confirm the
  suggested company, match the sender to the company it resembles, remember the
  sender as not-a-company, open an unparseable forward for correction, or
  archive a copy. One click applies it and records the decision in the Step 4
  correction ledger.
- Issues gained multi-select and bulk actions — **Confirm all from this
  sender**, **Dismiss tracking-only**, **Archive duplicates** — each reporting
  how many succeeded, naming the first failure, and offering an undo that runs
  the exact inverse action. Undo after a bulk confirm returns the email to
  "suggested"; the evidence already captured stays in the company's Evidence
  Library, as stated in the toast.
- Near-duplicate detection was added: bodies are normalized (quote markers,
  URLs, addresses and numbers removed) and compared as word shingles, blocked
  by sender or subject so this is not an all-pairs scan. Copies are **linked to
  one canonical email, never deleted** — the canonical is the best-parsed copy,
  not merely the earliest — and collapse under it in the Inbox behind a "show
  linked copies" disclosure. The exact-duplicate links the processor already
  records stay authoritative.
- Company confirmation moved into one shared module so the detail page and the
  bulk bar capture evidence, resolve stale matches and write feedback events
  identically.

### Why it was done

The real inbox audited on 18 September 2026 had 18 preserved emails, 12 of them
in "Needs Review", ordered only by date — so a confirmed competitor's pricing
announcement sat below a routine newsletter, and the same Tangelo Pulse email
appeared twice with no relationship between the copies. Every decision was
per-email: confirming eight forwards from one sender meant eight page visits.
Nothing told the user *why* a record was worth opening.

### Goal and user value

A product marketing manager opens Issues and the work is already sorted, with
the reason for each position visible and one obvious next action per row.
Repetitive decisions collapse into a single reviewed action that can be undone,
and two copies of the same email stop being two separate jobs. The ranking is
arithmetic over named signals, so it is reproducible, testable and arguable —
the user can disagree with a chip rather than with a black box.

### Verification and boundary

Prepared on `feat/email-intake-feedback-learning`; not merged and not deployed.
No schema change: duplicate grouping and priority are derived at read time from
rows the list query already returns, so nothing new is stored and no migration
was required. Deterministic tests cover whole-word keyword matching, each
priority signal and demotion, the resemblance threshold rejecting unrelated
senders, suggested-action selection, stable ordering across repeated runs, body
normalization, the Tangelo pair collapsing onto the cleanly parsed copy, three
copies collapsing to one canonical, and unrelated emails from the same sender
staying unlinked. Bulk actions are capped at 50 emails per request, run through
the owner-scoped repository, and delete nothing. The full repository test suite
(336 tests), strict TypeScript, lint and the production build pass. The
authenticated browser flow has not yet been accepted, so this entry does not
assert a visible or deployed capability.

## Prepared 24 September 2026 · Corrections become labelled examples and confirmed link rules

### What changed

- Every user correction is now written to an append-only, owner-scoped ledger
  (`ei_user_feedback_events`): company match confirmed or rejected, a sender
  marked as not-a-company, a corrected subject/sender/date, a link dismissed or
  restored, and an analyst comment. One repository helper writes all of them,
  and a failed ledger write never blocks the correction that produced it.
- Dismissing the same class of link in three separate emails from one sender
  now offers a rule — "always dismiss these" — on the spot. Accepting it stores
  a remembered link rule; matching links are then shown as dismissed with the
  rule named on the link, and the Links section lists every rule with how often
  it has been applied and a **Remove rule** action.
- **Check link destinations** skips any link a confirmed rule already answers,
  so those outbound fetches are no longer made and are reported back as
  "skipped by your remembered rules".
- The competitive analysis prompt now receives the sender's recent corrections
  and standing instructions as guidance, so the model is not asked to re-make a
  judgement the analyst has already overruled.

### Why it was done

Corrections were previously terminal: dismissing the same tracking link on
every newsletter from one sender taught the system nothing, and the next email
from that sender repeated the same unclassified links and the same outbound
resolution fetches. Only `not_company` patterns had any downstream effect.

### Goal and user value

Repeated manual triage of the same sender stops being repeated. A product
marketing manager corrects a link class three times, confirms one rule, and
from then on those links arrive already set aside and cost nothing to check.
Learned behaviour stays explicit: a rule is only ever created by confirming a
suggestion, every affected link says which rule affected it, stored evidence is
never silently rewritten, and removing the rule restores the previous behaviour.
Observation alone never changes behaviour on its own.

### Verification and boundary

Prepared on `feat/email-intake-feedback-learning`; not merged and not deployed.
Deterministic tests cover link-signature identity, the three-emails threshold,
restores cancelling a dismissal, rules never being re-suggested, fetch-skipping
only for confirmed rules, and the display overlay. The full repository test
suite, strict TypeScript, and lint pass. Migration
`20260924100000_email_intake_user_feedback_events.sql` was applied to the linked
Supabase project on 24 September 2026 with explicit approval; both new tables
have row-level security enabled with owner-scoped policies, and the ledger has
no update policy at all. The schema change is additive and creates no rows: no
existing table, evidence record, or correction was altered. This entry does not
assert an application deployment.

## Merged 24 September 2026 · Optional Langfuse tracing for routed AI tasks

### What changed

- Added one opt-in Langfuse trace for each task executed through the shared AI
  Reasoning Router, with spans for deterministic model selection, provider
  generation or embedding attempts, repair, and output validation.
- Grouped related tasks by workflow, used stable task-derived trace IDs, and
  recorded router feedback as scores on the same trace.
- Attached provider usage and application-computed cost to each attempt, while
  masking bearer tokens, API keys, and JWT-shaped credentials before export.

### Why it was done

The existing D1 and Cost Lab records explain aggregate routing and spend, but
they do not provide a single per-task view of selection, fallback, repair,
validation, and feedback. Diagnosing an unresolved Email Intake analysis
therefore required piecing together several records.

### Goal and user value

Operators can trace why an Email Intake analysis or grounded question selected
a model, retried, failed validation, or incurred its recorded cost. Routing
behavior remains deterministic and unchanged; the new trace is diagnostic.

### Verification and boundary

The change is merged in `14619eb` (pull request 50). Its focused tracing tests,
the repository test suite, strict TypeScript, lint, and production build passed
at the merge boundary. Tracing remains a no-op unless both server-side
Langfuse credentials are configured, and it can be disabled explicitly.
When enabled, full prompts and outputs are exported for all sensitivity levels,
including confidential Email Intake tasks. That is a deliberate data-handling
boundary and requires the same explicit private-data approval as the routed AI
workflow; this entry does not assert deployment, credentials, or enablement.

## Merged 20–24 September 2026 · Resilient link evidence, company confirmation, and tracked destinations

### What changed

- Email Detail now loads link evidence behind its own failure boundary. A
  missing column, migration mismatch, or transient query failure shows an
  inline **Links unavailable** state while the preserved email and all other
  review tools continue to render.
- Moved Links out of the collapsed provenance drawer and into the primary
  triage flow beside the company-match decision. Link rows now have a visible
  disclosure indicator, direct destination access, and clearer
  check-destination and capture-as-evidence actions.
- Added a CI schema-drift test that checks every column in the repository's
  link-evidence projection against the complete Supabase migration history.
- Replaced runtime-locale client timestamps with deterministic UTC formatting
  across Email Intake client surfaces to prevent server/browser hydration
  differences.
- Added Cost Lab reference data for the first-party `link-resolution` provider,
  its `redirect-resolve` model, and an audited zero-cost rate so every checked
  destination can persist its usage event instead of failing at ingestion.
- Company confirmation now resolves saved Supabase matches against the current
  Market Signals catalogue by stable ID, unambiguous name, or sender domain.
  Stale or failed confirmations return a structured, readable error instead of
  exposing an empty-response JSON parsing failure.
- Link resolution now follows bounded HTTP refresh, HTML refresh, explicit
  JavaScript redirects, and HubSpot's no-JavaScript fallback. LinkedIn company,
  profile, and post destinations classify as social, while useful UTM values
  appear as campaign context without retaining opaque click identifiers.

### Why it was done

Email Detail previously failed as a whole when the deployed link-evidence
schema lagged behind the repository query. Even when the query succeeded, the
Links section was buried inside implementation provenance, and
locale-dependent timestamps could produce different server and browser text.
HubSpot wrappers also returned a 200-OK intermediary page, so the HTTP-only
resolver mislabeled website and LinkedIn destinations as tracking. Saved
company suggestions could likewise carry an ID from another runtime.

### Goal and user value

A PMM can always review the preserved source, company match, notes, and
analysis even if link evidence is temporarily unavailable. When links are
available, their destinations and capture actions are visible at the point of
triage, reducing the work needed to turn a forwarded email into usable
evidence. Campaign metadata is readable at a glance, and a valid saved company
suggestion can survive differing database IDs without silently guessing.

### Verification and boundary

The linked Supabase migration ledger is aligned through migration
`20260918170000`, and a read-only query returned 454 link-evidence rows. Strict
TypeScript, lint, the 300-test suite, and the production build pass, including
a deliberately rejected link query that proves Email Detail still renders, a
migration-coverage guard for all selected columns, and a guard tying the
resolution route's telemetry identifiers to deployable Cost Lab reference
data. Authenticated Chrome acceptance against this branch opened the Tangelo,
Workiva, and Instagram link-only records: each rendered without a crash,
showed Links in the main flow with category badges, and emitted no new
hydration mismatch.

After explicit approval, the Tangelo action checked its five unresolved
destinations against the linked non-production email ledger. All five
resolved: four were classified as tracking and one as utility; the two
already-classified unsubscribe links were not fetched. That run exposed a
missing Cost Lab provider mapping, which is corrected by forward migration
`0017_link_resolution_cost_mapping.sql`. The five failed telemetry writes were
then reconciled through the normal ingestion API and read back as five page
events, all estimated at zero USD with no missing-rate issue. The application
changes and D1 reference migration were merged through pull requests 48 and 49
(`2d8f8a0`, `cd9ecd1`). The approved live checks used the linked non-production
email ledger; no application or D1 deployment is claimed by this entry.

A subsequent approved Tangelo recheck resolved all four remaining wrappers:
three now point to `tangelo-software.com` and classify as content, while the
LinkedIn destination classifies as social without fetching the robots-blocked
social page. The content rows display the retained `hs_automation` source,
`email` medium, `11170973-WEBCTA - Website CTAs` campaign, and content ID.
Strict TypeScript, lint, all 306 tests, and the production build pass. Local
confirmation against this linked email correctly reports that Tangelo is not
present in the local three-company D1 catalogue; it does not silently create a
company or misapply the saved production-linked match.

## Deployed 31 August 2026 · Production auth stability and inbound address verification

### What changed

- Restored the `NEXT_PUBLIC_SUPABASE_ANON_KEY` Worker binding that was dropped
  during the Cloudflare Access / Supabase identity consolidation work, and
  made the shared app-shell Email Intake status lookup and Supabase session
  resolution fail closed (signed-out/disconnected) instead of throwing.
- A verified email address that matches the signed-in account's own login
  email is now auto-verified immediately; it no longer requires a separate
  Postmark click-through link, since Supabase Auth already proved ownership
  at sign-in.
- Deployed the Postmark server token to the production Worker and verified
  the sending domain, so click-through verification for any other forwarding
  address now sends successfully.

### Why it was done

The identity-consolidation work removed the anon-key binding without
updating the code paths that still read it, which crashed every page's
server-rendered shell (not only Email Intake) with a Cloudflare 1101 error.
Separately, adding your own already-authenticated email as a forwarding
address failed outright because outbound Postmark sending was not yet
configured.

### Goal and user value

The application is reliable again app-wide, and a user can start receiving
forwarded evidence from their own address immediately after signing in,
without waiting on a verification email that could not previously be sent.

### Verification and boundary

Rolled back the two affected production versions immediately on detection,
then verified the fix directly against `app.pmm.zone` (previously-failing
routes returned normal responses, and a live `wrangler tail` session showed
no further exceptions) before promoting it to 100% traffic. No RLS policy,
sender-verification requirement for non-owner addresses, or data-retention
behavior changed.

## Implemented locally 30 August 2026 · Single-user Evidence workspace

### What changed

- Kept the existing Supabase Auth session and `auth.uid()` RLS ownership path
  for single-user Email Intake while retaining Cloudflare Access verification
  at the application boundary.
- Deferred the implemented identity bridge behind a second-user beta-readiness
  gate with its rollout flag remaining false.
- Reframed module navigation around Inbox, Evidence, Issues, and Settings.
- Consolidated the existing accessible text and private preview derivatives
  into one clearly labelled source-artefact viewer, placed the grounded chat
  beside it as Evidence Copilot, and moved notes, comments, parser fields,
  jobs, corrections, and immutable identifiers into expandable review and
  provenance drawers.

### Why it was done

An auth rollout is unnecessary risk for the current single-user workspace and
was blocking progress on the evidence-review experience. The older Detail
screen also gave parser operations and two separate screenshot controls more
prominence than the source artefact and grounded review task.

### Goal and user value

The user can review a preserved source and ask grounded questions in one
workspace while retaining access to every existing correction and provenance
control. Preview labels now state their derivative limitations instead of
implying high-fidelity reconstruction.

### Verification and boundary

This is local application work only. It adds no migration, backfill, bridge
activation, deployment, or production-traffic change. Existing Supabase RLS,
signed-link authorization, sender verification, and confidential-provider
gating remain unchanged.

## Implemented 7 August 2026 · Review operations and company linkage

### What changed

- Added review lifecycle actions, automatic Market Signals company suggestions with explicit confirm/dismiss decisions, and reusable sender-specific interpretation patterns.
- Added an owner-authorized raw-delivery screenshot path that is isolated from the canonical parsed preview and preserved MIME.
- Kept company suggestions reversible and user-confirmed; matching evidence and decisions remain auditable.

### Why it was done

Reviewers previously had to repeat company linkage and sender context manually, while the parsed preview alone could not show the message exactly as it arrived.

### Goal and user value

Email evidence can move through review faster without weakening provenance: future messages reuse confirmed context, and users can compare the delivered source with the canonical parsed record.

### Verification and boundary

Focused company-match, raw-preview, sender-pattern, lifecycle, tenant-ownership, and migration tests cover the new behavior. Raw links remain short-lived and checksum-verified, and no suggested company relationship becomes authoritative until the user confirms it.

## Implemented 6 August 2026 · Confidential AI provider gate

### What changed

- Added an explicit Email Intake module policy that requires a complete provider approval for confidential competitive analysis, embeddings, and chat.
- Added fail-closed provider attestations covering retention mode, an approval-record reference, and optional region. Incomplete or misspelled configuration leaves the provider unapproved.
- Excluded unapproved providers before scoring, preventing them from serving as either the primary model or a fallback, and advanced the routing policy version to `2.2.0`.

### Why it was done

Email content was correctly labelled confidential, but provider metadata did not enforce account-level retention or contractual approval. OpenAI `store: false` controls application-state storage and does not by itself establish Zero Data Retention.

### Goal and user value

Private email content now leaves PMM OS only through an explicitly reviewed provider boundary. When no provider has been approved, the AI feature fails safely without making a provider call.

### Verification and boundary

- Focused router/provider tests prove unapproved providers receive zero invocations, approved candidates work, and fallbacks remain restricted to approved profiles.
- No provider account has been asserted as approved and no environment has been enabled. Publishing application changes does not enable Email Intake AI; a human-owned approval record, controlled configuration, and separate acceptance are still required.

## Public-safe work remaining

This is the factual roadmap suitable for the application release-notes page. Operational configuration, credentials, approval records, and detailed security findings remain in private engineering and governance records.

1. **Private AI approval and controlled enablement.** Complete the service and data-handling review, record the approved operating scope, validate with synthetic content in a controlled environment, and enable the feature only after acceptance. Until then, private email content remains outside external AI processing.
2. **Data lifecycle.** Set retention periods and complete account deletion across original messages, attachments, and derived files, then verify that the cleanup leaves a consistent audit result.
3. **Access and release assurance.** Repeat private-access and record-ownership checks, confirm anonymous access is denied, and retire unused legacy paths before access is broadened.
4. **Integration operations.** Complete planned authentication maintenance and credential rotation for external integrations, add bounded timeout and rate behavior, and finish monitoring and response runbooks.
5. **Backup and recovery.** Define recovery objectives, confirm coverage for records and stored files, and complete a non-production restore and reconciliation exercise.
6. **Configuration and product acceptance.** Keep deployment configuration and documentation aligned, prove setup from a clean environment, and complete accessibility, browser, and end-to-end acceptance before production reliance.

## Released 5 August 2026 · Onboarding, sender verification, and lifecycle emails

### What changed

- Restored the real verified-address list, add-address form, and resend/disable actions onto live `ei_verified_email_addresses` rows in `/email-intake/settings`, replacing the temporary hardcoded forwarder list.
- Backfilled genuine verification for the two addresses the temporary bypass previously allowed, then removed `supabase/functions/_shared/temporary-forwarder-allowlist.ts` and inlined the sender-authorization check in `postmark-inbound` to require an enabled, verified address for every sender.
- Restructured Settings into four visually separated steps: verify an address, get your alias, optionally allow-list more senders, and done — the last step adds a one-time "email me a short guide" action and a "save to address book" `.vcf` download.
- Added `ei_lifecycle_emails` plus two atomic claim RPCs (`claim_ei_lifecycle_email_once`, `claim_ei_lifecycle_nudge`) and wired three triggered outbound emails: a post-verification guide, a first-successful-upload confirmation, and a half-needs-review nudge that can re-fire on a later crossing.
- Removed the Inbox "Search email" / "Capture forward" header actions and the "Forward into Email Intake" section, and added forwarding-note guidance copy encouraging users to say why a forward matters and what it relates to.

### Why it was done

Sender verification, the personalized alias, and the manual capture form were previously three inconsistent surfaces — a stubbed allowlist in the UI, fully built but unused verification components, and dead capture affordances left over from the pre-Postmark release. None of the lifecycle moments (verification, first upload, sustained low-quality intake) had any user-facing acknowledgment.

### Goal and user value

A user can now complete onboarding as one coherent sequence, understand exactly which addresses are trusted, and receive timely nudges that explain what to do next — without a hardcoded bypass standing in for real security.

### Verification and boundary

- Lint, strict TypeScript, the full 156-test suite, and the Vinext production build pass.
- The lifecycle-emails migration, RPCs, and edge-function changes are deployed to the linked non-production Supabase project; both `claim_ei_lifecycle_email_once` and `claim_ei_lifecycle_nudge` were live-exercised directly (one-time claim, first/second crossing, reset-below-threshold, re-crossing) with all temporary rows cleaned up afterward.
- The backfill script verified both previously-bypassed senders now have real `is_verified = true` rows before the bypass was removed.
- Not yet manually exercised: clicking "Email me a short guide" and "Save to address book" in the running UI, and observing a real Postmark delivery for any of the four lifecycle email types. The send path reuses the already-verified `lib/postmark/send.ts` client, but end-to-end delivery through the UI is still a recommended manual check before calling this fully accepted.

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
- The owner-authorized signed-link route was published in the private Sites release. The current local Supabase Detail now includes a click-to-load preview control; hosted acceptance remains separate.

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
3. **Backend and protected route deployed and live-verified.** Sanitized HTML artifacts, remote-content controls, protected preview links, isolated PNG rendering, object checksums/versioning, source-change regeneration, and preview-only recovery are complete. The visible click-to-load control is implemented locally and awaits hosted acceptance.
4. **Done, pending a manual UI delivery check.** Onboarding, sender verification, and lifecycle emails: the verified-address list/add/resend/disable UI is restored onto real `ei_verified_email_addresses` rows, the temporary forwarder bypass is retired (with a backfill for the addresses it covered), Settings presents an explicit verify → alias → optional allow-list → done sequence, a capture-address vCard download and a one-time "email me the guide" action are added, three triggered lifecycle emails (post-verification guide, first-upload confirmation, half-needs-review nudge) are wired through atomic claim RPCs, Inbox is simplified, and forwarding-note guidance copy is added. See [onboarding and lifecycle emails prompt](email-intake-onboarding-and-lifecycle-prompt.md).
5. **Implemented locally; hosted acceptance remains.** Review intelligence now includes the click-to-load sanitized screenshot, selectable-text inline comments with hide/show/edit/delete state, versioned competitive evidence extraction, company narrative comparison, knowledge-graph projection, segmented semantic indexing, and a human-in-the-loop question flow through the existing AI Reasoning Router. External AI processing remains disabled until its separate approval and controlled-enablement work is complete. See [review intelligence prompt](email-intake-review-intelligence-prompt.md).
6. Full review operations: boundary/recipient edits, duplicate decisions, retry/dead-letter controls, and stable issue codes.
7. Expose the new pgvector semantic records through hybrid retrieval, PostgreSQL FTS, reciprocal-rank fusion, filters, similar-email provenance, and portfolio-wide company/theme views.
8. Senders, organizations, generic-domain safeguards, collections/export, themes/suggestions, and filtered timelines.
9. Feature-flagged grounded questions with authorized chunks, claim-level email/chunk citations, note/source separation, and insufficient-evidence handling.
10. Retention and account deletion automation, observability, rate/content limits, secret redaction, complete fixture/unit/integration/e2e coverage, accessibility, recovery drills, and launch privacy/security review.
