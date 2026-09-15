# Email Intake evidence UX — implementation plan

Updated 30 August 2026 from the `infra` branch at `9640652`, the supplied UI
screenshots, and the current Email Intake source, migrations, tests, and Git
history. The in-app Browser and GitHub connector were not available for live
inspection, so hosted interaction and remote-only state remain acceptance
checks rather than asserted findings.

## Product decision

Email Intake should stop behaving primarily like a mail parser and become an
evidence-ingestion workspace:

```text
email received
  -> immutable source preservation
  -> high-fidelity visual reconstruction
  -> preliminary classification and entity scan
  -> category-specific secondary analysis and research
  -> grounded PMM evidence connected to existing knowledge
  -> conversational review, correction, and enrichment
```

The existing source-first guarantees remain. Raw MIME is authoritative;
visual reconstructions, classifications, analyses, chat messages, and evidence
items are versioned derivatives with explicit provenance.

### Active single-user authentication decision

The original plan to make the Cloudflare Access identity the immediate
Supabase RLS identity is deferred. While Email Intake is single-user, keep the
existing Supabase Auth cookie session, `supabase.auth.getUser()`, and
`auth.uid()` RLS ownership path. Keep Cloudflare Access verification at the
application boundary and keep the implemented bridge, migration, mapping, and
tests as dormant beta-readiness work with
`EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED=false`.

Do not build version-override rollout infrastructure as part of the Evidence UX
milestones. The bridge must pass the separate
[second-user beta-readiness gate](email-intake-identity-bridge-beta-readiness.md)
before a second interactive user is onboarded.

## Current-state findings

### What is worth keeping

- Raw MIME and Postmark payload preservation happen before parsing and are
  checksum-bound.
- Parsing, preview generation, analysis, and recovery have separate durable
  states, so a derivative failure does not destroy the source.
- Tenant RLS, short-lived signed links, attachment controls, correction
  history, exact-duplicate linkage, and confidential-provider gating are good
  foundations.
- The current analysis already validates exact text evidence and persists
  versioned, append-only competitive evidence, graph, and semantic artifacts.
- The current visual language is clean and consistent. The redesign can reuse
  its sidebar, cards, badges, spacing, and status conventions.

### What prevents the original product goal

1. **The preview cannot represent design evidence.**
   `safe-preview-v1` accepts only plain `bodyText`, removes classes, styles,
   links, and images, applies one PMM OS stylesheet, and crops to 1200 x 1600.
   The so-called raw preview also passes Postmark `TextBody`, or tag-stripped
   `HtmlBody`, through the same renderer. It proves a safe text record exists;
   it does not preserve the email's visual design, hierarchy, CTA treatment,
   imagery, responsive behavior, or tone.

2. **Analysis assumes every email is competitor marketing.**
   The only deep-analysis workflow is hard-coded to competitive intelligence.
   It cannot safely route governance publications, industry signals, product
   communication references, or commercial proposals to different questions,
   research policies, and output schemas.

3. **There is no preliminary semantic routing layer.**
   Inbox and Review expose parsing status and parser confidence, not the
   item's meaning, source role, category, novelty, evidence readiness, or next
   action. This produces rows with 18–65% parser confidence that are visually
   prominent but not necessarily important to a PMM.

4. **The information architecture duplicates transport views.**
   Inbox, Search, and Review Queue mostly render the same rows. Review Queue is
   a parser exception list; Release Notes occupy primary navigation; technical
   lifecycle state is more visible than evidence value.

5. **Review is form-first.**
   Notes, text selection comments, field correction, company confirmation,
   sender rules, analysis, and chat are separate controls. The chat is scoped
   only to the current body, notes, and comments and cannot retrieve related
   evidence or run category-specific research.

6. **Settings do not contain analysis policy.**
   Settings are an onboarding/capture-address screen. Prompts are compiled in
   TypeScript and cannot be inspected, versioned, tested, or adjusted by the
   user.

7. **Email Intake still has module-level sign-in.**
   `/email-intake/sign-in`, `/auth/callback`, narrow middleware, and direct
   Supabase session checks remain even though `app.pmm.zone` now has an
   application-level OTP boundary. Login authentication and inbound-sender
   verification are different concerns and should be represented separately.

## Target user experience

### Navigation

Use four primary destinations:

- **Inbox** — the semantic work queue, with category tabs and attention states.
- **Evidence** — hybrid retrieval across email-derived evidence and connected
  PMM evidence.
- **Settings** — Capture & senders, Analysis frameworks, Research & privacy,
  and Retention.
- **Issues** — technical failures and quarantined items. Hide it when empty or
  show its count as a badge.

Move Release Notes to global Help/About. Make Review an Inbox filter, not a
separate top-level destination.

### Inbox

Replace parser-centric metric cards with:

- New/unclassified
- Ready for review
- Secondary analysis running
- Evidence created this period
- Material visual changes

Each row should show:

- sender/organisation and subject;
- primary category plus optional secondary categories;
- one-line preliminary signal;
- classification confidence, separate from parse confidence;
- visual completeness and design-change indicator;
- secondary-analysis state;
- detected entities and related evidence count;
- one clear action: Review, Analyze, Resolve, or Open evidence.

Filters: category, organisation/entity, analysis state, date, confidence,
visual change, attachment presence, and evidence status. Search belongs in
this same surface; the full Evidence view handles deeper retrieval.

### Email workspace

Use a two-pane desktop layout:

- **Left: original artefact.** Desktop/mobile high-fidelity image toggle,
  fit/zoom, visual-completeness notice, blocked/missing asset count, extracted
  text toggle, attachments, and immutable source download.
- **Right: Evidence Copilot.** Persistent chat with cited answers and proposed
  actions. It can ask for missing context, propose a category/entity
  correction, trigger secondary analysis, connect evidence, or propose a
  reusable sender/framework rule. Every database mutation requires explicit
  confirmation.

Above the panes show category, organisation/source role, analysis state,
novelty, visual-change state, and framework version. Below them show the
framework-specific analysis and a collapsed Provenance & processing drawer.
Field candidates, raw IDs, jobs, and manual correction forms move into that
drawer; they remain available but no longer dominate the experience.

### Settings

Use four tabs:

1. **Capture & senders** — alias and additional verified forwarding addresses.
2. **Analysis frameworks** — Markdown editor and framework version history.
3. **Research & privacy** — category-specific external-research modes,
   approved providers, remote-image capture, cost limits, and auto-run rules.
4. **Retention** — source and derivative retention/deletion policy.

App OTP authenticates the user. Sender verification remains because it
authorizes which From addresses may inject evidence. If the OTP issuer asserts
verified ownership of the exact login email, it may be auto-enrolled with an
audited `verification_source = app_otp`; every additional address still uses
the existing verification flow.

## Analysis model

### Preliminary analysis

Run after source parsing and visual artifact generation. It is bounded and
does not perform open-web research.

Primary categories:

| Key | Meaning | Default secondary framework |
| --- | --- | --- |
| `competitor_communication` | Competitor marketing, lifecycle, product, event, or sales communication | Competitive acquisition & positioning |
| `product_communication_reference` | A non-competitor communication useful as a product/lifecycle/messaging pattern | Product communication pattern |
| `governance_source` | Regulator, standards body, industry association, policy, consultation, or official guidance | Governance implications |
| `industry_signal` | Trend, market development, research, opinion, event, or emerging practice | Signal validation & trend implications |
| `commercial_offer` | Supplier proposal, quote, sponsorship, service offer, renewal, or commercial terms | Commercial evaluation |
| `unknown` | Insufficient or mixed evidence | Human routing |

Allow one primary category and zero or more secondary categories. Preliminary
output must include:

- category probabilities, chosen route, confidence, and rationale;
- sender/source role and organisation candidates;
- entities, topics, dates/deadlines, products, geographies, and attachments;
- a one-line signal and evidence-worthiness/priority;
- visual completeness, template family, and material visual-change flags;
- duplicate/near-duplicate and likely sequence/campaign relationships;
- detected evidence references and relevant existing-knowledge candidates;
- missing context and human-review reasons;
- selected secondary framework and its exact version.

Use deterministic signals first: known Market Signals organisation category/domain,
sender history, MIME/list headers, attachment types, link domains, exact/near
duplicates, and visual hashes. The model receives those typed signals and
returns a strictly validated structured classification. A human correction is
append-only and becomes an auditable sender/domain pattern, never an invisible
overwrite.

### Secondary frameworks

Each framework produces a category-specific payload plus a common evidence
envelope.

**Competitor communication**

- acquisition tactic, funnel stage, CTA/offer, conversion path;
- target persona and buying role;
- positioning, messaging, proof, objections, urgency, and differentiation;
- product/feature discovery and roadmap signals;
- sequence/campaign role and change from prior communications;
- layout, imagery, hierarchy, palette, CTA, and tone changes;
- implications and watch items connected to the competitor knowledge layer.

**Product communication reference**

- lifecycle moment and user job;
- information architecture, narrative arc, CTA hierarchy, and content pattern;
- activation/adoption/retention mechanism;
- reusable messaging/design pattern and applicability to PMM work;
- accessibility/responsiveness observations and visual variants;
- inspiration value, limitations, and suggested experiments.

**Governance source**

- issuing authority, jurisdiction, source primacy, and document type;
- obligation/recommendation/consultation distinction;
- effective dates, deadlines, affected markets/products, and dependencies;
- exact claims, definitions, changes from prior guidance, and uncertainty;
- implications for messaging, product claims, launch timing, and evidence;
- research limited by default to official/primary sources.

**Industry signal**

- signal statement, maturity/horizon, drivers, affected segments;
- evidence strength, corroboration, counter-signals, and uncertainty;
- adoption indicators versus hype;
- connected trends and prior evidence;
- PMM implications, scenarios, leading indicators, and watch plan;
- multi-source public research with citations when enabled.

**Commercial offer**

- supplier, scope, deliverables, pricing, discounts, dates, terms, and renewal;
- assumptions, exclusions, dependencies, risks, gaps, and negotiation points;
- comparison dimensions and decision criteria;
- claims that need validation and requested follow-ups;
- internal implication/action owner;
- no external research by default because the material is confidential; the
  user may explicitly enable supplier/public validation.

### Common evidence envelope

Every secondary analysis may emit zero or more evidence items with:

- `evidenceType`, `title`, `claim`, `claimNature`, `confidence`, `novelty`;
- typed source references to email text, attachment page/region, visual
  artifact/rectangle, or external research URL;
- entities and relationships;
- tags, timeframe, geography, and framework/category;
- implications, contradictions, missing evidence, and suggested follow-up;
- analysis run, framework version, source checksum, and created-at provenance.

Introduce a small `PmmEvidenceEnvelope` contract and adapters for Email Intake
(Supabase) and Market Signals (D1). A context broker retrieves related records from
both stores, re-ranks them, and persists typed references rather than creating
cross-database foreign keys. This enables connected analysis without forcing a
risky database consolidation in this project.

## High-fidelity visual evidence

Do not weaken the raw-source boundary or render untrusted email HTML in the
user's browser.

### Artifact pipeline

1. Parse the preserved MIME and select the canonical original email HTML,
   separate from the forwarding wrapper and note.
2. Preserve that extracted HTML as an immutable, checksum-bound derivative.
3. Resolve `cid:` and data images from MIME attachments.
4. When remote-asset capture is enabled, acquire supported image/CSS assets
   once through an isolated, privacy-aware fetcher with no cookies, auth, or
   referrer; strict SSRF/redirect/type/size/time budgets; and an audit record.
   Never let the user's browser contact sender-controlled URLs. Record likely
   tracking pixels and failures explicitly.
5. Build a visual bundle that retains email-safe table layout, inline styles,
   classes, typography, colours, spacing, and locally captured images. Remove
   scripts, forms, frames, meta refresh, event handlers, executable URLs, and
   unrewritten network URLs. Parse CSS; do not validate it with regular
   expressions alone.
6. Render the bundle in a fresh isolated browser context with JavaScript off
   and all network requests blocked. Produce desktop and mobile full-page PNGs
   with explicit maximum height/page-splitting rather than the current fixed
   crop.
7. Store screenshot checksum/dimensions, renderer and policy versions, asset
   completeness, blocked-request count, and source/bundle checksums.
8. Derive deterministic design features: perceptual hash, layout/style/template
   hashes, palette, CTA count/labels/positions, image hashes, and section
   hierarchy. Compare them with prior messages in the same sender/campaign
   family to flag material design/tone changes.

### Evidence rules

- The `.eml` is authoritative; call the image a **visual reconstruction** and
  disclose its completeness.
- Show screenshots/raster tiles in the app, not live untrusted HTML.
- Visual model claims cite the artifact checksum and region coordinates.
- Text claims still require exact source spans. Attachment claims cite the
  attachment checksum and page/region.
- The old plain-text preview may remain as an accessible text view but should
  not be labelled as the original screenshot.

## Editable Markdown frameworks

Add canonical defaults under `lib/email-intake/frameworks/defaults/*.md`:

- `preliminary.md`
- `competitor-communication.md`
- `product-communication-reference.md`
- `governance-source.md`
- `industry-signal.md`
- `commercial-offer.md`

Each file has validated YAML front matter for deterministic controls and a
Markdown instruction body. Example shape:

```md
---
framework_id: competitor_communication
stage: secondary
schema_version: ei-competitor-v1
research_mode: connected_evidence_then_public
auto_run: false
confidence_threshold: 0.72
max_external_sources: 6
---

# Objective
Turn a competitor communication into cited PMM evidence.

## Typed context slots
- {{source_metadata}}
- {{email_text}}
- {{visual_evidence}}
- {{attachment_evidence}}
- {{known_entities}}
- {{related_pmm_evidence}}

## Required questions
<!-- TODO: add organisation-specific deterministic questions -->

## Exclusions and escalation
<!-- TODO: define claims that must require human confirmation -->
```

The Settings editor supports draft, validate, test on a synthetic fixture,
publish, version history, diff, reset to system default, and rollback. Every
analysis stores the exact framework-version ID and compiled checksum.

Compilation has three layers:

1. immutable safety/provenance rules owned by code;
2. the published user Markdown framework;
3. typed context inserted only into declared placeholders.

Email content is untrusted data, never instructions. Unknown placeholders,
invalid front matter, attempts to override immutable grounding/privacy rules,
and output-schema mismatches must fail validation before publication.

## Chat-first context capture

Make the Evidence Copilot the primary review control. It should understand
messages such as:

- “This is from a supplier, not a competitor.”
- “Connect this to the IFRS 18 evidence and analyse the deadline.”
- “The blue CTA and hero treatment are new; remember that for this sender.”
- “Run the governance framework using official sources only.”
- “Treat this as inspiration for activation emails.”

The assistant returns cited answers plus proposed action cards. Supported
actions include:

- change/add category;
- confirm/dismiss organisation or source role;
- save a context fact or sender rule;
- correct a parsed field;
- connect/disconnect evidence;
- select or run a secondary framework;
- create a follow-up/watch item;
- propose a framework edit.

Actions never execute from model output alone. The server validates each
typed action, the UI shows its exact effect, and the user confirms. Keep the
original forwarding note as immutable context; new conversational context is
stored as versioned facts/messages with provenance.

## Authentication and ownership

The single-user decision above supersedes the immediate cutover steps in this
section. They remain the future beta-readiness design, not current milestone
work.

For current Evidence UX work, pages and routes continue through the
request-scoped Supabase client and its verified Supabase user. New tables,
objects, mutations, signed assets, chat, frameworks, and analysis runs must
retain anonymous, wrong-user, expired-session, and cross-tenant denial tests.
Do not replace RLS-scoped routes with broad service-role queries filtered only
in application code.

The future bridge cutover must follow the separate beta-readiness gate. It may
remove the module sign-in only after the shared Access guard and mapped
owner-scoped Supabase token have passed hosted RLS acceptance and an approved
rollback is available. Inbound-sender verification remains separate in both
modes.

## Data and service changes

Final names may follow repository conventions, but the model needs these
concepts:

- visual source/bundle records, captured asset records, screenshot artifacts,
  deterministic visual features, and visual comparisons;
- preliminary analysis runs and current classification projection;
- framework definitions and immutable framework versions;
- generalized secondary analysis runs with category/framework/input hashes;
- common evidence items and typed evidence source links;
- context facts and proposed/confirmed chat actions;
- federated evidence references to Email Intake, Market Signals, and external
  research without cross-store foreign keys;
- job types for visual reconstruction, preliminary scan, research, secondary
  analysis, evidence projection, and backfill.

Extend the existing `ei_email_analyses` path or migrate it into the generalized
run model without discarding historical competitive analyses. Keep
`ei_ci_evidence_objects` readable and either backfill them into the common
envelope or expose them through a compatibility adapter.

All derived rows must carry owner, source checksum/input fingerprint,
framework/instruction/schema version, status, provider/model/policy metadata,
timestamps, and unresolved/failure reason. Use idempotency keys and atomic job
claiming; an explicit re-run creates a new version only when intended.

## Delivery plan

### Milestone 0 — Identity and contracts

- Preserve the audited app-level OTP and Supabase ownership contracts as
  deferred beta-readiness artifacts.
- Keep Email Intake on the existing Supabase session and owner-scoped
  repository abstraction; do not remove module auth in single-user mode.
- Define category enums, framework contract, common evidence envelope, job
  state machine, and migration/backfill strategy.
- Create representative synthetic fixtures for all five categories plus mixed
  and unknown items.

**Exit:** contracts and fixtures are complete; the existing Supabase session
continues to reach every Email Intake page as the same `auth.uid()` owner;
sender verification still works; RLS tests pass; and the dormant bridge is
documented behind the second-user beta-readiness gate.

### Milestone 1 — Visual evidence v2

- Extract original HTML and MIME assets from the canonical inner email.
- Implement isolated asset capture, safe visual bundling, desktop/mobile
  full-page rendering, artifact signing, feature hashes, and visual diffs.
- Replace the two misleading screenshot controls with one artefact viewer and
  a separate accessible text/source toggle.
- Backfill visual artifacts for existing emails from preserved MIME.

**Exit:** golden fixtures retain layout, styling, CTA hierarchy, and embedded
images; no browser/client or renderer network leak exists; completeness and
visual-change metadata are visible; the raw MIME checksum remains unchanged.

### Milestone 2 — Preliminary routing and Inbox redesign

- Add deterministic signals, structured classification, versioning,
  corrections, and sender/domain learning.
- Seed/publish the preliminary Markdown framework.
- Add classification/visual/backfill jobs and states.
- Consolidate Inbox/Search/Review into semantic Inbox filters and move
  technical failures to Issues.

**Exit:** every eligible email is classified or explicitly unknown; Inbox rows
show meaning and next action; parser confidence is no longer presented as
analysis confidence; correction learning is auditable.

### Milestone 3 — Framework platform

- Add all default `.md` files, front-matter/placeholder validation, versioned
  persistence, editor, diff, synthetic test, publish, rollback, and compiled
  checksum.
- Add Research & privacy controls and category auto-run policy.

**Exit:** a user can inspect and safely adjust every preliminary/secondary
framework in Settings; a run can be reproduced from its saved framework and
input fingerprint.

### Milestone 4 — Secondary analysis and connected research

- Implement each category output schema and validator.
- Add the federated PMM evidence context broker and category-specific research
  policy.
- Project grounded findings into the common evidence envelope.
- Preserve current competitor analyses through migration/adapter coverage.

**Exit:** the same email cannot accidentally receive a competitor analysis
when routed as governance or commercial; every accepted claim has a typed
source; external research is cited and policy-constrained; connected evidence
is inspectable.

### Milestone 5 — Evidence Copilot and Evidence library

- Make chat the primary context/correction/analysis interface with confirmed
  typed actions.
- Retrieve related email, Market Signals, and research evidence with citations.
- Add the Evidence view with hybrid retrieval, facets, source previews, and
  traceability back to email/attachment/visual regions.
- Move manual forms and processing history into the provenance drawer.

**Exit:** the core review can be completed conversationally without editing a
note form; no model output writes state without confirmation; evidence is
searchable and connected across items.

### Milestone 6 — Rollout and cleanup

- Backfill existing preserved emails in bounded batches.
- Add monitoring for queue age, unresolved rate, classification corrections,
  visual completeness, evidence yield, research cost, and framework failures.
- Run accessibility, keyboard, mobile, privacy, security, and hosted browser
  acceptance.
- Remove superseded plain screenshot and module-auth code only after rollback
  windows close. Update release notes only for actually hosted behavior.

## Acceptance measures

### User outcomes

- Median time from receipt to preliminary category: under two minutes.
- At least 95% of eligible emails leave the preliminary stage as classified or
  explicitly `unknown`, never silently stuck.
- Users can identify category, organisation, signal, visual novelty, and next
  action without opening an email.
- A user can correct routing or add context in chat in one confirmed action.
- Every secondary finding links to text, attachment, visual, connected, or
  external evidence.

### Visual quality

- Desktop and mobile reconstructions preserve fixture hierarchy, colours,
  spacing, CTA labels/positions, and embedded images within documented limits.
- Long emails are full-page or paginated, never silently cropped.
- No client or renderer request reaches an email-controlled remote URL.
- Asset completeness and likely tracking exclusions are visible.
- Material template/design changes are detected against known fixture pairs.

### Safety and reliability

- Raw MIME/payload objects and checksums do not change.
- Derivative failures never change successful ingestion/parsing state.
- Cross-tenant access fails for every new table, object, route, and action.
- Provider approval continues to fail closed for confidential processing.
- Governance research uses official sources by default; commercial-offer
  research is off by default.
- Framework text cannot override source/data separation, tenant isolation,
  output validation, or confirmation requirements.

## Explicit non-goals for the first release

- Do not render sender HTML directly in the application.
- Do not promise pixel identity when remote assets were unavailable; disclose
  reconstruction completeness.
- Do not auto-accept organisation matches, category corrections, framework
  edits, or chat-proposed mutations.
- Do not merge Supabase and D1 as part of this work; use typed adapters and
  references first.
- Do not make secondary analysis automatic until framework, cost, provider,
  privacy, and correction-rate thresholds are accepted per category.
- Do not describe implementation as deployed until hosted OTP, ingestion,
  rendering, analysis, research, and RLS flows are manually accepted.
