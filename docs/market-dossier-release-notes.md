## Dashboard truth and complete audit summary (UI/UX audit A14)

**Status:** implemented locally on `audit/ui-ux-app-flows`; deployment not verified. A14 adds no migration or dependency. The [A01-A14 summary](ui-ux-implementation-summary-2026-10-26.md) includes the documentation reconciliation inventory; the [Notion-ready update](notion-ui-ux-update-2026-10-26.md) awaits manual publication.

- **What changed:** workflow spend identifies linked company/action/full UTC record time, with IDs in technical details and explicit unlinked-company/first-usage fallback. Cost per successful usage event is named for its actual denominator. Spend/routing apply their reporting period; quotas are current rolling-window state. Operations declares all-date bounded coverage, filters history before its newest-50 limit and distinguishes requested/started time. Policy review declares its latest-5,000 decision sample/date bounds.
- **Why:** UUID-heavy labels hid the work's identity, active rows could starve history after a shared limit, and generic recent-period copy misrepresented all-date data.
- **Goal and user value:** distinguish repeated company runs and inspect the right operation/result without inferring exhaustive or recent-period coverage.

Validation: 86 connected tests, actual isolated SQLite joins/history queries, production build and baseline-only TypeScript diagnostics. All four local dashboard views showed correct descriptions/date-control visibility and no document overflow at 320/768/1280px. Exact final lint/documentation checks and limitations are in the [audit](ui-ux-audit-2026-10-26.md#a14-validation-and-behavior). No production mutation, new deployment, live email or paid AI call.

## Responsive and accessible inspection (UI/UX audit A13)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed. A13 adds no migration or dependency.

- Files grid/card sizing and the bulk-label selector now constrain intrinsic widths. Wide file tables scroll locally, including with very long names and labels; preview Markdown, metadata and original filenames wrap or scroll within their cards.
- Native filename preview buttons expose their destination/selection, move focus into the preview and offer **Back to file list** with origin-focus restoration. A filtered-out origin falls back to the persistent file-list region. Pointer row opening remains available without duplicate filename-click fetches. Preview errors have an explicit retry action.
- Daily spend retains its visual chart and adds a native **View all values as a table** disclosure. Every full UTC date and formatted USD amount is available without hover, including zero and sub-cent values. Calculations and reporting periods are unchanged.

Validation: 72 connected tests; production build; changed-file ESLint and diff checks; TypeScript has only the six known baseline test diagnostics. Browser validation covered long-name/multi-label Files, bulk selection and all preview views at 320/390/768px and desktop, keyboard activation/view switching/return, failed-read retry, 90-day chart disclosure and final Dataset/More navigation. See the [audit](./ui-ux-audit-2026-10-26.md#a13-validation-and-behavior) for boundaries. No production write, deployment, commit or live provider call.

## Recoverable settings and guide delivery (UI/UX audit A12)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed. Apply the Supabase migration `20261026210000_email_intake_guide_delivery.sql` before deployment, in addition to the earlier A09/A10 D1 prerequisites.

- Alias, sender and guide-history reads fail independently into visible unavailable/retry states. Failed reads never unlock duplicate setup. The quota section remains visible with explicit recovery instead of disappearing.
- Guide state is per intended recipient, with atomic service-role reservation and attempt-guarded finalization. Confirmed failures are retryable; accepted recipients are skipped, including concurrent requests; newly verified recipients remain eligible.
- Provider acceptance is labelled **submitted**, not delivered. Lost responses, timeouts, server errors and abandoned submissions remain unresolved and require administrator reconciliation before resending. Legacy account-level claims become conservative unknown-recipient states, never proof of delivery.
- Verification resend announces the address and next steps, or correctly explains automatic verification without a send. Guide instructions now point to Dataset Files and explicit review/import.

Validation and limitations are recorded in the [audit](./ui-ux-audit-2026-10-26.md#a12-validation-and-behavior), with the administrator recovery procedure in the [README](../README.md#settings-and-guide-delivery-recovery). No production mutation, migration application to a linked backend, deployment, commit or real email send.

## Persona corrections and consistent work queues (UI/UX audit A11)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed. A11 uses the existing revisioned persona JSON aggregate and adds no migration.

- All creation fields are correctable on the same persona. Revision conflicts return explicit feedback without discarding the draft; corrections preserve research, sources, nested ICP details and proposal decisions. Creation now navigates to its saved detail without a competing refresh.
- Defined a non-destructive duplicate/archive policy: intentional variants may share names, no automatic merge/permanent deletion, confirmed archive with read-only history and revision-safe restoration. Active Dataset totals, shared lists and all lens/journey choices exclude archived profiles. Unavailable URL selections are disclosed rather than appearing to apply a lens.
- Pending proposal decisions and claims needing validation have separate, consistent counts and linked queues across Dataset, library, detail and shared layers. Source-less baseline claims also enter validation. Saving evidence from validation opens the decision queue; accepting/rejecting updates reconciles both units.
- Labelled each lens's actual effect and distinguished buyer committee work from content targeting classification. The documented/inspectable crosswalk offers related accepted-Signal filters, explicitly leaves non-equivalent stages unmapped and never converts classifications or invents persona relations. Existing stage IDs, model prompts and policies remain unchanged.

Validation is recorded in the [audit](./ui-ux-audit-2026-10-26.md#a11-validation-and-behavior). No production writes, deployment, commit, new dependency or live/paid AI request.

## Positioning meaning and persistence (UI/UX audit A10)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed. Apply `0036_positioning_revision.sql` after `0035` before deployment.

- Selected A10's **confirmed reset** option rather than axis-pair history: changing/swapping axes atomically clears every company's placement and invalidates pending suggestions, explicitly including outside the selected scope. Returning to old axes starts empty; unchanged axes preserve positions.
- Free-form labels remain drafts until saved, then switch to clearly labelled manual axes without rubric scoring. Rubric axes expose anchors/endpoints. Scoped assessment, topic candidates, generation and review use displayed active competitors; axis selection itself stays workspace-wide.
- Added labelled numeric initial placement and adjustment controls alongside drag/nudge, including partial suggestions. Failed placement/removal/axis writes preserve the last saved view. A shared mutation lock prevents overlapping map and panel writes.
- Added revision-guarded writes and exact-proposal review conflicts, including change-away-and-back protection, stale Signal/rubric checks, atomic placement/review and rejection of scoring results returned after an axis change. Suggestions remain proposals until review and never overwrite hand placements during generation.

Validation is recorded in the UI/UX audit: targeted D1 regressions, connected scope/setup tests, production build, ESLint, migration lint and diff checks. TypeScript retains only the six known baseline test diagnostics. Local browser checks used synthetic Signals/proposals and intercepted scoring, not live AI. No production mutation, deployment, commit or dependency addition.

## Connected readiness, review and recovery (UI/UX audit A09)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed. Apply migration `0035_brief_readiness.sql` before deployment.

- Company profiles connect bounded captured-material counts, separate pending decisions and accepted understanding, and the same deterministic readiness check used by briefing composition. Missing inputs link to capture/analysis; no event or report is required for setup.
- Briefings persist readiness snapshots. Context's ready list excludes superseded, insufficient and legacy/unverified versions; company briefings no longer fall back to superseded output. Saved history, provenance and individual Markdown downloads remain available. Readiness is generation-time, not a freshness guarantee.
- Header activity preserves known running/review work on failed or malformed polls, labels it stale and offers retry. Counts are operations rather than candidates, with exact review routes. Dashboards separates current work from history and connects results and issue recovery.
- Sources now have configured/discovered groups and organisation, class, state, kind and text filters. Exact candidate configuration and ignore decisions persist; configuration neither captures material nor calls AI. Unsupported access opens the real manual source-entry destination; archived companies remain read-only. Manual capture versus regulator schedules is explicit.
- Campaign hooks link to the supporting insight and evidence. Onboarding and empty states teach Dataset -> Exploration -> explicit review -> Context without obsolete Regulators-menu or aggregate-export instructions.

Validation: 144 focused workflow tests and 25 supporting migration/navigation/scope tests passed; production build, changed/new-file ESLint, migration lint and diff checks passed. TypeScript reports only the six previously recorded diagnostics in untouched tests. Local browser checks covered ready/unverified/history distinctions, input prerequisites, stale activity/retry/invalid responses/empty success, exact review routes, persisted source configuration/ignore/filtering/manual recovery, hook support and onboarding guidance. New controls were inspected at 320px; source tables retain local scrolling. No production write, deployment, new dependency or live/paid AI request.

## Connected regulatory facts and dates (UI/UX audit A08)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed.

- Connected Dataset regulatory updates and evidence detail to exact-source Statements, accepted Signals, proposed/reviewed dates and Context Timeline, with links back to triage and immutable evidence. Existing records and citations are reused; no per-company regulation copies or inferred applicability were added.
- Added a shared **Regulatory market context** include/hide control to Exploration and Context. Regulators are included independently of selected competitors by default; `market=0` hides them, including from server-validated reading and gap-search selections. Tabs and navigation preserve the choice; explicit regulatory handoffs reveal context and retain the competitor subset.
- Added source/object filtering before query limits and regulatory labels across knowledge views. Context's competitor matrix remains competitor-only. Proposed/rejected events stay distinct from accepted dates; triage never accepts proposals. Publication metadata cannot establish a regulatory effective date.
- Preserved duplicate/archive behavior: duplicate capture does not multiply eligible Statements/updates; evidence archive prevents new reading but retains reviewed dates, and archived regulator date links reveal read-only history. Connection failures show Unavailable and are logged rather than reporting empty success.

Validation: 64 focused and 28 supporting regression tests, production build, changed-file ESLint and diff checks passed. TypeScript remains blocked only by six previously recorded diagnostics in untouched tests. Local browser checks covered cited reading -> proposal -> real persisted review -> focused Timeline/source return, independent inclusion across Exploration tabs/Context, triage independence and 320px controls. Providers were intercepted; live extraction quality was not evaluated. No production mutation, deployment, schema migration or dependency change.

## Reviewed Timeline events from chat (UI/UX audit A07)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed.

- Added explicit **Find timeline candidates** for selected stored excerpts and optional, off-by-default suggestions alongside cited reading answers. A separate confidential extraction task costs up to $0.08 per selected organisation; count/combined ceiling and proposal persistence are disclosed before approval. Ordinary reading remains unchanged unless opted in.
- Reused the existing event extractor, durable operations, company review queue and feedback path. Server-reconstructed exact Statement spans prevent citation forgery and unselected-source leakage. Proposals keep source/chat/task provenance; extraction never creates accepted events or searches.
- Added inline review/description/type/date edits, source inspection, rejection reasons, save-for-review links and accepted-event links. Source-supported date edits preserve month/day precision; publication/effective dates stay separate, retrieval dates cannot anchor events, and unresolved-date excerpts cannot be accepted. Windows use separate labelled boundaries, not a new interval model.
- Added partial-set review, whole-request validation before writes, atomic edited acceptance, duplicate-insertion guards and explicit review conflicts. Provider/save failures remain visible; retry targets unresolved organisations. Existing matching events link to inspection instead of being merged.
- Context Timeline opens and focuses deep-linked events even beyond the current window. Conflicting type/review filters widen with an explanation; unavailable scope/state is explicitly reported.

Validation uses mocked providers and local D1/browser fixtures only; it does not establish live model extraction quality. No new dependency, schema migration, production mutation or deployment.

## Explicit gap search and cited reading (UI/UX audit A06)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed.

- Added explicit question, summary, supported comparison and supporting-Statement reading tasks over selected stored excerpts. Existing confidential routing, provider approval, quota, citation validation and 120-statement coverage rules remain in force. Reading failures expose retry without invoking search.
- Added **Search for missing evidence** and a direct gap-search action. The user reviews the public query/company and approves charges first; ordinary chat never searches. Reuses the existing instrumented Tavily/OpenAI search wrappers with a distinct gap-search workflow in Dashboards. Search remains provider-billed without a per-task dollar cap, disclosed before approval.
- Search URLs are uncaptured leads, not stored evidence or chat input. Search time and unverified publication dates are distinct. Selected pages pass the existing safe public collector without paid rendering, then require text/title review and explicit dataset-sharing confirmation.
- Discard and search/collection failure store nothing. After confirmation, stored source excerpts enter the reading selection and can support cited follow-up answers. Supporting-Statement candidates are exact excerpts with use/reject/source actions, not independently saved model claims. No Timeline events are created by A06.

No schema migration, new provider/dependency, deployment, production mutation or live provider request was required for validation. Prompt contract tests used mocked outputs; live model quality is not established by these tests.

## Inspectable capture and preparation (UI/UX audit A05)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed.

- Added the account-private captured-email inventory in Dataset -> Files, linked from capture Settings, with an explicit 100-newest window, status counts, per-email review and imported-evidence links. Errors remain visible with retry.
- All captured emails now require review and explicit consent before copying reviewed text/metadata into the app-access dataset audience, including confidently matched emails. Raw captured emails remain private. Existing/archived imports report already present without creating or restoring evidence.
- Manual preparation no longer requests AI. Optional title assistance discloses its bounded input/routing/cost, displays current/proposed titles and requires Apply; rejection and provider/validation failure leave the source and current review unchanged. Deterministic conversion and manual text editing remain available; no automatic full-body AI cleanup was introduced.
- Unified display titles across Files and evidence/Exploration while retaining original filenames. Added truthful preparation states and attention handling for source-only PDFs/decks; Text ready does not mean insights or events were created.
- Source panes distinguish retained binary downloads, sanitized email previews, remote links and unavailable assets. Upload asset-storage errors now surface instead of silently discarding the original.

No schema migration, dependency change, production write, deployment or live AI request was required.

## Aggregate export removal (UI/UX audit A04)

**Status:** implemented locally on `audit/ui-ux-app-flows`; not deployed.

- Removed the global **Export market dossier** button, section-picker dialog, aggregate Markdown API and its export-only serializer. The retired `/api/v1/competitive-intelligence/dossier` endpoint no longer serves downloads.
- Context remains the place to inspect knowledge and the reviewed Timeline; no replacement aggregate export was added.
- Individual company dossiers, stakeholder briefings and their Markdown downloads are retained. No stored data, composition logic or Timeline behavior changed.

## Market dossier rail shell

**Status:** implemented on branch `claude/competitive-intelligence-redesign-b85764` ([pull request #54](https://github.com/yasinsky/P2000OS/pull/54)). Deployment is not verified; migrations `0020` and `0021` must be applied to production first.

### What changed
- New left-rail shell with Dataset, Exploration, Context, Regulators, Dashboards and Settings, driven by the Figma Make "Market dossier" wireframe, with light/dark tokens scoped to `.rail-app`.
- Global company scope in the URL (`?scope=`) and a **Self** company (migration `0020`, one at most).
- Settings and Dashboards now hold all model-routing, AI-usage, quota and cost visibility, backed by the existing Cost Lab, router and operations data.
- Companies, Sources, the Email inbox and Personas moved into Dataset; the evidence library and email search into Exploration; insights, briefs and briefing into Context; governance evidence into Regulators with editable impact and status (migration `0021`).
- Initially introduced **Export dossier**, a deterministic Markdown file from stored data; removed by A04 above.
- A header activity pill replaces the sticky task bar on new views.
- Old URLs redirect. Retired: the legacy companies, sources, evidence, search, insights, briefs and briefing list pages, the `/me` page, the temporary identity-bridge routes, unused chart and helper code, and about 370 unused CSS rules.

### Why it was done
The earlier layout followed pipeline objects. The new layout follows the PMM's workflow (collect, explore, interpret, monitor) and keeps operational AI detail out of the work views.

### Not included
Cross-evidence AI chat, positioning map, file upload, a scheduler, an editable monthly budget, and channel/customer-profile filters on Regulators. The overview, stakeholder briefing, persona lens, release notes and Email Intake review/settings/detail pages still use the earlier shell, task bar and (for the email Evidence Copilot) AI cost hint. Company, evidence, insight and brief detail pages and the Issue Center now render in the rail shell with their earlier content styling.

## Files, statements and persona lens

**Status:** implemented on `claude/market-dossier-redesign-review-4ed713`. Migration `0022` (labels) must be applied to production before deploying.

### What changed
- **Dataset → Files** is the default tab: drop `.eml` or `.pdf`, review the converted Markdown, company and labels, then **Add to dataset**. Conversion is deterministic (postal-mime, unpdf); no AI runs during ingestion. Forwarded emails are attributed to the original sender; the company is guessed from the sender's domain, then names, and always confirmed by a person.
- **Needs attention** filter on Files replaces the Issue Center link in the Dataset header. Issue Center remains reachable from Dashboards because stored issue records link to it.
- **Exploration → Statements**: sentence-level excerpts of captured evidence with theme filter, source checklist and **Ask about the evidence** (an AI call that answers only from statements in scope and must cite them). Statements are derived on read, never stored. Sentiment is not shown: there is no labelled set to check a model against yet.
- **Persona lens** selector in Context and Exploration: insights that mention the persona's priorities move up by at most 15 points (the stored score is unchanged); statements that match are listed first. Deterministic; no model call.
- Copy follows the Figma Make file: "Competitors only", "You", "Generate dossier".
- Light theme is the default; dark is opt-in from the rail.

### Not included
`.pptx` conversion, sentiment, positioning map and per-regulator scan cadence.

## Context overview: buying-stage coverage across companies

**Status:** implemented on `claude/multi-company-timeline-context-825a21`. No migration; reads the stage classifications from migration `0031`.

### What changed
- **Context → Overview** has a **Buying-stage coverage** card: one row per company in scope (Self first) and one column per buying stage, plus "No stage". Cells are evidence counts; shade is the company's share of its own evidence, so volume alone does not look like strength. Deterministic; no model call.
- A company whose stage data is unavailable is left out rather than failing the page.

### Timeline layers
- **Context → Timeline** has two optional layers, off by default and kept in the URL (`signals=1`, `stages=1`): **Show signals** and **Show stage shifts**.
- A signal is drawn in its company's lane at the date of the earliest evidence it cites (it has no date of its own); the tooltip says how many pages carry it and links to Exploration → Signals. Only accepted or edited signals show.
- A stage shift is a month where the dominant buying stage of a company's evidence changed from the previous month. Evidence is bucketed by its own date, months with fewer than two classified items are skipped, and ties go to the earlier stage. It states where content moved, not why. Deterministic; no model call.
- Without migration `0031` the layers are empty and the timeline still renders.

### Not included
Market-level Trends across entities that cite signals.

## Positioning axes from signals

**Status:** implemented on `claude/multi-company-timeline-context-825a21`. Migration `0034` must be applied to production before deploying. Spec: `docs/positioning-axes-from-signals-plan.md`.

### What changed
- **Context → Overview → Positioning map** has an axis picker: default axes (breadth of offering, target buyer weight, optional delivery model) and suggested topic axes. A topic is suggested when at least three companies each have two or more accepted signals on it and the per-company share of signals on the topic differs by at least 0.25. Price is not an axis.
- **Suggest positions** asks a model to place each company, Self included, on the two chosen axes from its accepted self-description and third-party signals only. Each position carries a 0-100 score, a confidence word, a one-sentence rationale and at least two cited signals, all checked against stored signals. Companies with fewer than three such signals show "Not enough evidence".
- Suggestions are dashed dots. **Accept** places the company; dragging the dashed dot adjusts it and keeps the original suggestion in history; **Reject** needs a reason. A suggestion is marked stale when the company's signals change. Every decision writes a feedback event with the positioning policy version.
- Without an eligible model nothing is suggested and the operation records why; the manual map works as before. Editing the axis labels by hand returns the map to manual axes.

### Not included
Scoring on a schedule or per scan, map history over time, and more than two axes at once.
