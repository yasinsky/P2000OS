# PMM OS

AI contributors: start with the [shared working agreement](docs/ai/README.md); provider entry points are [CLAUDE.md](CLAUDE.md) and [AGENTS.md](AGENTS.md).

PMM OS is a product marketing workspace: **Dataset** collects and prepares sources, **Exploration** supports cited reading and explicit gap filling, and **Context** turns reviewed knowledge into comparisons, Timeline events and briefs. The root opens Dataset. Companies, Personas and Regulators share this flow; Email Intake is an optional capture channel rather than a separate inbox/review application.

**Dashboards** contains AI cost, routing and operational visibility; AI Cost Lab is not a separate module or navigation destination. D1 stores workspace intelligence, while preserved email and capture settings remain owner-scoped in Supabase. AI workflows use the server-side AI Reasoning Router.

See the [A01-A14 implementation summary and documentation inventory](docs/ui-ux-implementation-summary-2026-10-26.md) for the completed audit changes, validation and rollout boundaries. The 26 October UI/UX work is recorded in the Notion page "PMM OS (P2000OS): Logic and Structure" (change log, 2026-10-27). Work since then (Phases 0-5 of the [requirements evaluation and plan](docs/pmm-os-requirements-improvement-plan.md), PRs #101-#112) is summarised in [Automation, monthly cap and spend visibility](#automation-monthly-cap-and-spend-visibility) below.

## Navigation and views

The application shell is a left rail with Dataset, Exploration and Context as the primary destinations, plus Dashboards and Settings. On small screens, a single bottom row shows the three primary destinations and More; More contains Dashboards, Settings and the theme control.

| View | What it holds | Replaces |
| --- | --- | --- |
| **Dataset** (`/dataset`) | Files, Companies, Sources, Personas and Regulators; mark one company as **Self** | `/competitive-intelligence/companies`, `/competitive-intelligence/sources`, `/email-intake`, `/regulators` |
| **Exploration** (`/exploration`) | **Ask** (the single assistant panel; tab `statements`), Evidence library and email evidence search, Signals; plain-text evidence capture (`#capture`) | `/competitive-intelligence/evidence`, `/email-intake/search` |
| **Context** (`/context`) | Overview (Thinking points, matrix, stage coverage), Timeline, Dossiers (briefs); persona lens link. The positioning map and sentiment no longer appear in the UI (data and tables are kept) | `/competitive-intelligence/insights`, `/briefs`, `/briefing` |
| **Dashboards** (`/dashboards`) | Spend & usage (by company and by task, search and capture included, plus a search-and-capture credit view), Routing, Operations, Policy review | the retired Cost Lab dashboards |
| **Settings** (`/settings`) | Budgets & quotas (monthly spend cap, credit plans), Models & routing (policy, economy-task provider order), Email capture | the previous Settings page |

The header's **company scope** uses `?scope=` (All or an explicit company subset); a subset shows **Reset to all**. Legacy `scope=others` links are converted to explicit selections. Shared/global surfaces do not advertise a company filter. Dataset -> Regulators (`/dataset?tab=regulators`) uses its own regulator, jurisdiction, status, impact and type filters; a company selection does not hide regulators. The old `/regulators` route redirects to that tab while preserving supported filters and a selected update. Regulator add/edit/archive, capture/upload, cadence, update triage and history continue to use the same records and APIs; the move does not reset schedules or accept events.

The aggregate **Export market dossier** action and API have been removed. Inspect current knowledge and reviewed events in Context; individual company dossier and stakeholder briefing Markdown downloads remain available. Other old URLs redirect to the new views (see `next.config.ts`). All model-routing, AI-usage and cost visibility lives in Settings and Dashboards; the company, evidence, insight and brief detail pages and the Issue Center keep their URLs but render inside this shell (their content still uses the earlier styling, on a light surface in dark mode), and their AI cost hints are replaced by a button tooltip and the Dashboards view. The overview, stakeholder briefing, persona lens, release notes and Email Intake review/settings/detail pages still use the earlier shell and its sticky task bar. The design tokens for the new shell are scoped to `.rail-app` in `app/globals.css`; its components are in `components/rail/`.

D1 migrations are forward-only and must be applied to production before deploying code that needs them; `npm run db:production:check` stops the deploy otherwise. The latest is `0040_spend_visibility.sql`; migrations `0020`-`0040` each carry a prerequisite note below or in their PR (e.g. `0020` Self company, `0021` regulator review state, `0035`/`0036` readiness and positioning revision, `0037`-`0040` documentation discovery, capture override, knowledge relevance, spend visibility). Number new migrations after the highest file in `drizzle/`.

## Email Intake

Email capture is configured in Settings -> Email capture (`/settings?tab=intake`). Preserved arrivals are inspected and explicitly imported from Dataset -> Files. The old Inbox, email Search/Review/Detail and email-specific AI/chat application are retired; retained Supabase tables and historical release notes do not imply those UI features are current.

Postmark preserves immutable raw MIME with checksums and owner-scoped access. Existing backend parsing, attachments, safe previews and recovery remain separate from the current deterministic Files import/review flow. Current single sign-in uses the Cloudflare Access-to-Supabase bridge with RLS; there is no cookie-session fallback when the bridge is unavailable. Optional title assistance and cited reading retain explicit provider/approval boundaries. See [current Email Intake architecture](docs/email-intake.md#files-pipeline-and-single-sign-in-current) and [historical release notes and A12 update](docs/email-intake-release-notes.md).

### Settings and guide delivery recovery

Settings -> Email capture loads the alias, active senders and guide history independently. A failed read keeps the affected section visible with **Retry settings** and disables only actions that depend on that missing data; it never offers first-run setup for an unavailable alias or sender list. Retry reloads the current URL, including its settings tab. Budgets & quotas similarly retains an unavailable quota section instead of hiding limits or implying that they were reset.

**Email me a short guide** records each current verified, enabled recipient separately. The service-role-only reservation is atomic; concurrent requests cannot submit the same recipient twice. Confirmed provider rejection or missing outbound configuration leaves that recipient retryable. Successful recipients are skipped on retry, and a newly verified recipient remains eligible. Status labels distinguish requested, submitting, accepted by the provider, failed and unknown. "Submitted" means provider acceptance, not confirmed inbox delivery. Verification resends announce the destination, 24-hour link expiry and inbox/spam guidance; automatic account-email verification explicitly says that no email was needed. No resend cooldown is currently enforced.

Apply the Supabase migration [20261026210000_email_intake_guide_delivery.sql](supabase/migrations/20261026210000_email_intake_guide_delivery.sql) **before deploying A12**. It adds an owner-readable `ei_guide_deliveries` ledger with service-role-only claims/finalization and attempt-ID guards. Existing account-level lifecycle claims do not prove delivery: possible historical recipients are conservatively marked **unknown**, not successful and not automatically resent. Currently enabled verified addresses are used for historical manual claims; historical automatic guides use the account email. The old ledger is retained. The old one-time RPC rejects guide claims after migration so an older app version cannot bypass the new ledger; coordinate migration and app rollout (older guide requests can fail during that interval). First-upload and review-ratio nudges are unchanged.

There is no provider idempotency-key or delivered-webhook guarantee in this integration. A lost response, timeout, 5xx, malformed acknowledgement or crash after reservation is **unknown/unresolved**, not a safe automatic retry. Reload status first. An administrator must reconcile the ledger's recipient, type, attempt ID, timestamp and provider message ID against Postmark logs. Only after confirming **no acceptance** may the service-role operator change that exact `unknown`/abandoned `sending` row to `failed` (record the reconciliation reason in `last_error` and update `updated_at`); if accepted, set `sent` and the confirmed `provider_message_id` instead. Do not clear a live reservation, delete a ledger row or retry merely because a message has not arrived. Unknown outcomes intentionally require this check to avoid duplicate mail.

### Capture to Dataset preparation

Settings -> Email capture links to the **Captured emails · your account** inventory in Dataset -> Files. It shows the account's 100 newest received emails, regardless of company filters, with pending-import, capture-review, capture-error, already-present and dismissed counts. A failed inventory read is an error with retry, not an empty inbox.

Every captured email requires manual review, even when a company is confidently matched. **Add to dataset** requires an explicit confirmation that reviewed text and metadata will be copied from private capture into the app-access audience. The raw captured email stays account-private; the imported text can support dataset evidence, search, Statements and explicitly requested AI tasks. Company association alone never authorizes this copy. Reimporting an existing or archived email reports **already present**, creates no new file and does not restore archived evidence.

Manual review and conversion do not call AI. Optional **AI title assistance** discloses its input (up to 1,200 Markdown characters), configured confidential provider routing, economy tier and $0.01 task ceiling before requesting a suggestion. Compare the current/proposed title, then apply or reject it; failure or rejection changes neither the source nor the review. The title changes only on explicit application; original filenames, assets and text are retained independently. This is title preparation, not automatic full-text cleanup, analysis or Timeline-event creation.

Files, Exploration source lists and evidence details use the same document title. File states distinguish **Source stored**, **Text ready**, **Needs review**, **Processing**, **Unresolved** and **Failed**; Text ready describes readable text, not completed intelligence. PDF/deck conversion with no extracted body text remains source-only and needs attention unless usable text is supplied manually. Source previews distinguish retained binary assets, sanitized email HTML, remote source links and missing assets; raw captured email is not copied into Dataset.

### Responsive and accessible inspection

Dataset -> Files has one upload entry point. Drop or browse `.eml`, `.pdf`, `.pptx` and `.md` files; each is converted deterministically (Markdown, Source, Metadata) and reviewed before anything is stored. Release-notes entries (a Markdown file with `id, vendor, type, product, source_url, published, last_edited, content_hash` frontmatter) go through the same path, optionally with a `manifest.json` in the same selection: entries already stored (same `content_hash`) or unchanged since the manifest are skipped and listed, a changed entry is added as a new version, and files that cannot be read are listed, never skipped silently. They are still stored as immutable `release notes` evidence, and `POST /api/v1/competitive-intelligence/doc-discovery/release-notes` keeps working. The review step detects the company, lets you edit company, document type, product, date, source URL and labels, and compares the text with that company's Statements, Signals, company knowledge items and Events (`POST /api/v1/competitive-intelligence/files/compare`). Each finding is **matches**, **contradicts**, **overlaps** or **corroborates**, with the incoming excerpt beside the existing item and its source. A contradiction must be resolved before adding: keep both, incoming supersedes existing, existing supersedes incoming, or discard incoming; the other findings default to keep both. Decisions are recorded on the new evidence; existing evidence is never edited, a superseding upload is a new version linked to the one it replaces (when the replaced item rests on one document), and superseded or discarded Statements are archived and restorable. The review also lists the briefs and dossiers that may be affected (those citing evidence behind a finding first); none is recomposed automatically. The comparison is deterministic and read-only; the optional **AI comparison** is a separate action that needs an explicit consent checkbox, goes through the AI Reasoning Router (confidential input, economy tier, $0.02 task cap, monthly spend cap), only reclassifies pairs already found, and applies nothing by itself. Manual review and Add to dataset never call AI.

Dataset -> Files keeps wide file columns in a named, keyboard-focusable horizontal scroll region rather than widening the page. Filenames are native preview buttons with visible focus and selected state. Activate one with Enter or Space to move focus to its preview, use Tab to reach Source/Markdown/Metadata and activate the desired view, then use **Back to file list** to return to that filename. If filters have removed the originating row, focus returns to the file-list region instead. Pointer row selection remains supported. Preview loading and errors are explicit; **Retry preview** retries only that read. Markdown is a focusable scroll region; long filenames, labels, URLs and metadata stay within their own card/scroll region. Review, import, labels, dismissal and source privacy behavior are unchanged.

Dashboards -> Spend & usage -> Estimated spend per day provides **View all values as a table** below the visual chart. The native disclosure works with Enter/Space and exposes every UTC date (including year and zero-spend days) and its formatted USD amount, using exactly the same values/formatting as the pointer tooltips. The table has column/row headers and a caption, with a keyboard-focusable vertical scroll region for long periods. It represents estimated spend, not confirmed billing, and does not change date windows or cost calculations.

### Dashboard identity and coverage

Spend and routing task/attempt metrics apply the selected UTC period. Spend lists show the top 10 positive-cost workflows, with company (when linked), action and full UTC record time; unlinked workflows disclose **Company not linked** and use their first usage time in the selected period. Repeated company actions keep distinct workflow keys, and IDs are available only in expandable technical details. **Cost per successful usage event** averages priced successful events, not completed operations or runs; amounts and denominators are unchanged.

Operations is workspace-wide across all dates, not the spend date range or company selection. Current work loads up to 200 operations (running, queued, awaiting review, newest first within each state); history loads the newest 50 non-current or archived-company records by creation time, filtering before the limit. State counts describe that loaded history. Open issues show the latest 50 active-company records by last-seen time. Requested and actual started times are distinct and UTC-labelled; exact review/recovery links and archived read-only behavior remain.

Policy review uses the latest 5,000 recorded decisions across all dates and labels its sample/date bounds; it does not claim complete lifetime coverage or apply proposed changes. Routing quotas show current configuration/calibration over each scope's rolling window, not historical state for the selected reporting period.

### Explicit gap search and cited reading

In Exploration -> Statements, select excerpts for reading or use all eligible excerpts under the existing filters and coverage limits. Choose **Answer a question**, **Summarize selected excerpts**, **Compare supported claims**, or **Propose supporting Statements**, then send the task. Reading uses the existing confidential-provider approval, quota and standard-tier routing with a $0.05 task ceiling. Every cited reference must be a server-revalidated stored Statement in company scope; answer coverage and citations stay tied to that question. Statement proposals display the original excerpt, not a model-written replacement. Use or reject them for the next reading selection; Statements remain derived from immutable evidence, not independently saved AI paraphrases.

When information is absent, use **Search for missing evidence** beside an answer, or **Fill a gap with public search** without first making an AI call. Review/edit the proposed public query, choose one active company in scope with a configured website, and explicitly approve provider charges. Only that query and company name/website are sent to search—not evidence excerpts or chat history. Remove any private details before approval. The existing search wrapper uses one advanced Tavily query when configured, otherwise bounded OpenAI web search (up to six tool calls). It records usage in Dashboards under `ci-evidence-gap-search`; unlike routed reading, this existing search-provider path has no per-task dollar cap. Search is never automatic or triggered by ordinary question submission.

Results remain **uncaptured leads** with URLs, search time and unverified publication dates. A provider summary is never copied into the dataset or used as answer evidence. **Review page for capture** uses the existing public-URL/redirect/robots/content-size safeguards, with paid rendering disabled. Review/edit the extracted text and title, then explicitly confirm **Add reviewed source** to the app-access dataset. Discard stores nothing; unsupported/authenticated/empty pages and provider failures expose errors and retry. The reviewed text and final source URL are preserved, not a binary snapshot or monitoring schedule. Search/retrieval time is never substituted for publication time.

After capture, eligible exact Statements from the stored source are loaded into the reading selection, including when the source is outside the original paged list. Inspect coverage and ask again for a cited answer; no answer, claim or Timeline event is automatically created. Captured evidence persists normally and is linked directly. In-session source additions still obey company scope; search results and reading-selection changes are not persisted as knowledge.

### Reviewed Timeline events from chat

Use **Find timeline candidates** for the current selected excerpts, or opt into **Also suggest Timeline candidates alongside the answer** before sending a reading task. This optional step is off by default to preserve ordinary reading's cost/consent boundary. Extraction uses the existing confidential standard-tier router, with a separate $0.08 ceiling per selected organisation; the UI discloses the organisation count and combined ceiling before approval. It never searches the web. Suggestions alongside an answer use that answer's input snapshot, not later filter changes.

The server reconstructs the selected stored Statements, checks scope/dismissals, and passes exact excerpt spans to the existing event extractor. Proposed events retain source citations, task/operation provenance and the chat question. Publication and effective dates are distinct; retrieval dates never supply occurrence dates. Month-only dates stay month precision; dated windows can have separate labelled start/end candidates. **Needs date** excerpts cannot be accepted: collect/select source text resolving the date/year, then propose again.

Candidate cards show the organisation, type, date/precision, future status, exact excerpt and rationale. **Add to Timeline · review** opens description/type/date editing and explicit confirmation; date changes must be supported by a cited excerpt. **Reject candidate** stores a rejection with its reason. Proposals are already persisted: **Save for review · open queue** opens the existing company review queue without accepting anything. Partial reviews leave remaining proposals queued; accepted edits retain supersession history. Repeated proposals/clicks do not duplicate accepted events. Provider/save errors remain visible, and unresolved organisations can be retried without rerunning successful organisations.

Every accepted event links to Context Timeline with its company in scope, its detail open and the canvas focused on its date, including future events. Conflicting type/review filters are widened with an explanation; unavailable, rejected, archived or superseded selections are explicitly reported instead of displaying an apparently empty destination.

### Connected regulatory knowledge

Dataset -> Regulators remains the place to configure sources and triage updates. An update's **Connected regulatory knowledge** panel links the same preserved source to exact-excerpt Statements, accepted Signals and source-citing Timeline events. Evidence details and regulatory Timeline citations link back to the update. These handoffs preserve the selected competitor subset; they do not copy a regulation into each company's knowledge.

Exploration and Context include separately labelled **Regulatory market context** by default, independently of company selection. **Hide regulatory context** (`market=0`) excludes regulators from reading/search eligibility and knowledge views; the setting follows tab and primary navigation. Explicit source handoffs can include context again. Selecting a company never establishes that a rule applies to it. The positioning/comparison matrix remains competitor-only.

Regulatory Statements can support cited reading and reviewed chat event candidates through the normal confidential, opt-in flow. Publication and effective dates remain distinct; an effective date must be stated in a cited excerpt, not inferred from publication metadata. Only accepted events appear by default in Timeline's market lane. New/assessed/archived update triage never accepts a proposal or removes preserved Statements. Archiving evidence removes it from new reading, not reviewed event history; archived regulator event links explicitly reveal read-only history.

### Readiness, review and recovery

Company profiles connect the recent material window, pending decisions, accepted knowledge/Signals/events and the deterministic prerequisites for composing a briefing. The input check uses the same newest 20 evidence records and 12 insights as composition; these are bounded input counts, not whole-library totals. Missing prerequisites link to source capture, evidence analysis and the review queue. Empty extraction results, dated events and generated reports are not setup requirements.

**Products on the profile.** Products are read-only until the profile's pencil is pressed; Edit, Hide, Restore, **Read the support site** and **Add a product** live in editing mode. Reading the support site starts from a Support or documentation source registered under Sources (on any domain), then a scanned page on the company's own domain, then `support.`, `help.` and `docs.` subdomains. After a product link is added, the pages beside it on the same site (one level under the same path) are offered for adding; nothing is added without a tick. Both reads obey `robots.txt` and say when a site blocks them; an active per-host capture override (Dataset -> Sources) applies to them as it does to source capture.

Briefings now save their generation-time readiness check alongside immutable content and evidence links. Only active versions with a passing saved check appear as ready in Context. Superseded, insufficient and legacy/unverified outputs remain inspectable and downloadable as saved history. A saved check does not assert that old facts are still current; composition dates remain visible. Legacy outputs are not guessed ready from their title and are not automatically regenerated.

Activity polling failures retain known work with a stale/error message and retry. Review counts represent operations, not individual candidates; they open Issue Center and exact company review groups. Dashboards separates current operations from completed/failed and archived-company history, with result and issue-recovery links.

Dataset -> Sources separates configured sources from discovered candidates, with URL/name, organisation, class, kind and state filters. Configure source uses the stored candidate URL without fetching it or calling AI; Ignore persists the decision. Manual-access candidates open the real company Sources tab and add-source form. Ordinary capture remains on demand; existing regulator Background scan settings are the only recurring exception and still apply to newly configured regulator sources.

**Deployment prerequisite:** apply `drizzle/0035_brief_readiness.sql` to production D1 before deploying this change. Local setup includes the migration; `npm run db:production:check` enforces the production prerequisite. A09 was validated locally only; production was not changed.

### Positioning meaning and persistence

> The positioning map was removed from the Context UI in PR #103. The behaviour below describes the retained service, API and tables, not a current screen.

Context's positioning map uses either rubric-backed axes or explicitly labelled free-form/manual axes. Rubric anchors and endpoint meanings are inspectable. Free-form edits are drafts until saved and disable rubric suggestions; they never silently relabel existing scored placements.

Changing, swapping or replacing axes requires confirmation: the change atomically clears **all** saved company placements and invalidates pending suggestions, including outside the selected company scope. Returning to an old pair starts empty; this is an explicit-reset model, not per-axis-pair map storage. Reselecting the unchanged pair preserves placements. Axis choice remains workspace-wide; assessment, topic candidates, suggestion requests and review lists follow the displayed active competitors.

Select a company or dot to enter horizontal/vertical coordinates from 0 to 100. Native buttons/forms provide a pointer-free initial placement and adjustment path; focused saved dots also support arrow-key nudges. Suggestions have accept, numeric-adjust and reasoned-reject controls, including manual coordinates for a partially scored pair. Failed saves restore the saved point (or retain a failed removal), and the map and review panel share an in-flight mutation lock. Axis revisions reject late writes, including after a swap back to the original pair; decisions require the exact pending proposal IDs and current supporting Signals/rubric. Placement and proposal review commit atomically.

**Deployment prerequisite:** apply `drizzle/0036_positioning_revision.sql` after `0035` before deploying A10. It adds an axis revision guard, not map-history storage. The local setup and production migration guard include it. No scoring prompt/provider contract changed; local validation used synthetic data and mocked providers only.

### Persona maintenance, review and lens limits

Use **Edit definition** on a persona to correct every creation field: name, role group, summary, buying roles and ideal customer segment. Corrections keep the same ID, knowledge, sources, proposal history and committee mappings. Writes compare the current aggregate revision; a stale edit returns 409 instead of overwriting another person's work. The form retains failed drafts and warns before a reload discards them.

Names are not identity keys. Correct an existing persona rather than duplicating it; intentional variants may share a name, but should explain their different segment or context. There is no automatic merge or permanent-delete action. **Archive persona** requires confirmation and makes the retained profile read-only. **Restore persona** returns the same profile and pending work to the active library. Archived profiles are excluded from Dataset totals, shared API lists, Customer Journey and active lens choices. The archive flag lives in the existing revisioned JSON aggregate, so A11 adds no database migration.

Dataset, the library, cards, detail and shared layers separate **pending decisions** (proposals to accept/reject) from **claims needing validation** (blocks marked `needs_review` or lacking a usable source). Each work count opens its matching queue. Adding a proposal does not validate the underlying claim; accepting a sourced replacement resolves it, while rejection leaves the claim needing research. The existing shared API names `pendingUpdates` and `unresolvedKnowledge` remain compatible with these units. The same persona POST endpoint accepts `{ action: "edit", revision, title, roleGroup, summary, roles, segment }` and `{ action: "archive" | "restore", revision }`; archived profiles reject all writes except restore.

The lens has different, explicit effects:
- **Context:** deterministic term-based reweighting of Thinking points, not a filter on Signals, Timeline or positioning.
- **Exploration → Statements:** term-match sorting within the current result page, not a typed persona relation.
- **Persona lens / Customer Journey:** selected shared knowledge and prototype committee contributions; no automatic Signal/persona association.

#### Buyer committee journey / content targeting crosswalk

Signals and Evidence retain their eight-stage classification and policy identifiers; persona committee work retains its nine-stage vocabulary. The following links are **related-content filters**, never classification conversions or proof of persona targeting. The inspectable crosswalk appears on Customer Journey and each persona's journey view. Links open accepted Signals at the stated content stage with explicit All-company scope, without a persona filter.

| Committee journey stage | Related content targeting stage | Limit |
|---|---|---|
| Recognize the need | Problem identification | Problem-framing content, not a committee-role classification |
| Internal alignment | Unmapped | Can occur throughout the journey |
| Consider solutions | Solution exploration | Solution-discovery content, not inferred persona targeting |
| Evaluate vendors | Supplier selection | Evaluation can also span other content stages |
| Business case | Unmapped | Spans requirements, validation and purchase |
| Procurement & security | Validation & consensus | Procurement/security are only part of this broader content stage |
| Decision & sign-off | Unmapped | A committee milestone is not purchase/onboarding content |
| Implementation | Purchase & onboarding; Adoption & use | Related to both, not one equivalent stage |
| Renewal & expansion | Renewal & expansion | Matching names do not establish a persona relation |

## Multiple users

Everyone signs in through the same Cloudflare Access emailed link. Who they are decides where they work:

- **Admin** (you): the original `DB` database, all pages, Email Intake and Langfuse.
- **Member**: their own D1 database, bound as `DB_<NAME>` (for example `DB_FRIEND`), their own R2 prefix `w/<name>/`, and their own provider keys. No Email Intake or Langfuse.

`app_users` (in the admin database) maps email to role and workspace. While it is empty, everyone is admin, as before multi-user. `ADMIN_EMAILS` (comma-separated, a Worker var) always wins and is the way back in if the table is wrong.

AI, Browserless, Firecrawl and Tavily are shared by default with a monthly allowance per member (default $5, set on Settings, Users; members can lower it, not raise it). Members can connect their own keys under Settings, Provider keys, and calls on their own keys do not count against the allowance. Keys are encrypted with the `CREDENTIALS_MASTER_KEY` secret.

### Adding a member

1. Create the database and bind it in `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create p2000-friend
   ```
   ```jsonc
   { "binding": "DB_FRIEND", "database_name": "p2000-friend", "database_id": "<id>", "migrations_dir": "drizzle" }
   ```
2. Apply every migration to the new database, and 0041-0043 to the admin database:
   ```bash
   npx wrangler d1 migrations apply p2000-friend --remote
   npx wrangler d1 migrations apply p2000 --remote
   ```
3. Set the secret once: `npx wrangler secret put CREDENTIALS_MASTER_KEY` (32+ random characters; losing it makes saved member keys unreadable).
4. Deploy, then add the person in Settings, Users.
5. Add their email to the Cloudflare Access policy so they receive the login link.

Pausing a member in Settings, Users stops their access and their background jobs; their data stays.

Members do not inherit the admin's personas: the baseline that migration 0019 seeds into a new database is removed the first time the member opens Personas, and they build their own with the wizard at `/personas/new` (see `docs/personas.md`).

## Automation, monthly cap and spend visibility

Phases 0-5 (PRs #101-#112) changed how the workspace fills itself. The authoritative design is [the requirements evaluation and plan](docs/pmm-os-requirements-improvement-plan.md).

- **Monthly spend cap (Settings -> Budgets & quotas).** An enforced USD cap covering AI and search, measured against recorded usage for the UTC month. When reached, AI and search stop and say so. Only recorded usage counts. **Automatic work runs only when a cap is set.**
- **Daily job.** The Worker cron (`0 5 * * *`) runs, each step isolated so one failure does not stop the rest: due regulator scans; expiry of stale documentation hypotheses; a refresh that adopts own-domain recurring sources (competitors only, cut back to the section root) and scans the due ones; AI filing of Signals and events from companies with new evidence; and enrichment (regulator evidence analysis, and feature-relevance suggestions for one competitor per run).
- **AI files, you correct.** Confident Signals and events are filed as accepted but labelled **AI, unreviewed**, with Confirm and Reject. Less confident results stay in the review queue. Thinking points and briefs read Signals, so they no longer wait on Insights.
- **Sources.** Discovery separates official pages from third-party ones by declared hosts. *Fill history* captures dated pages from a feed or sitemap up to 18 months back. A `careers` source class exists. A logged, 30-day, per-host **capture override** can bypass robots.txt for one competitor host (Dataset -> Sources). The capture tool is Firecrawl or Browserless, with an escalation ladder, politeness limits and a circuit breaker; the company **Documentation** tab runs the bounded documentation-discovery loop.
- **Knowledge model.** Competitor product items carry relevance (direct, background, noise; AI suggests, you decide); regulations named in Signals become tracked/ignored candidates; regulatory attributes and persona topics are filled; extraction receives past corrections and notes; Onboarding shows market dependencies.
- **Onboarding (five steps, each with a Next button).** *Competitors*: discovery reads what your website says the product does, searches that product category on the web and on review and catalogue sites (G2, Capterra, Trustpilot, Product Hunt; at most 8 searches), and an AI step ranks the companies found by how directly they compete (0 to 100, with one reason each). Without an eligible model the order falls back to corroboration. Suggestions are a checklist with bulk add; scans and event extraction run in the background. **Not a competitor** removes a suggestion, re-ranks similar ones and is passed to the next run as a negative example; competitors you name yourself steer the searches. *Sources*: the scan recognises site sections from URLs in several languages (a `product_pages` class, "Products"), checks the conventional addresses for the site's language, and retries a blocked page through the configured browser capture tool inside the monthly allowance (robots.txt Disallow rules still apply). Cookie banners and pop-ups are removed before text extraction. *Context*: an illustrative timeline of up to 10 dated candidates at 80%+ confidence, the event review queue, and an entry point for regulated markets. A "Back to setup" bar shows on other views until setup is finished.
- **Ask (Exploration).** One assistant panel: evidence chat, regulator chat, gap check against your own company, questions for you (saved as annotations that extraction reads), and SWOT and two-axis quadrant frameworks built on dossier composition. Trends gain a deterministic narrative card.
- **Spend visibility (Dashboards, Settings).** Spend by company and task, with work tied to no company shown as a shared line. Credit plans (credits and price per month) value search and capture usage so it counts towards spend and the cap. Firecrawl and Tavily show live balances; Browserless is estimated from capture time against the plan.
- **Free-tier model.** A Gemini adapter handles *economy* tasks on public evidence only, in a user-set order of use with fallback to a paid model. Material drawn from emails or uploads is sent as internal and is never accepted by the free tier.
- **Database read budget (PR #112).** Links no longer prefetch pages, status checks pause in hidden tabs and poll every 30 s when only review work is open, and table-existence checks are cached per Worker instance, to stay inside the free D1 daily read allowance.

## Competitive Intelligence

Competitive Intelligence is available at `/competitive-intelligence`. It provides:

- a portfolio of up to 10 active companies;
- configured public HTML/text sources and manual plain-text evidence submission;
- SSRF-aware URL validation, redirect revalidation, robots-policy checks, timeouts, response limits, and explicit unsupported/authenticated states;
- append-only evidence versions protected by database triggers;
- retrieval history, exact-hash duplicate links, deterministic extraction, normalization, classification, and processing history;
- a controlled PMM taxonomy with user correction states;
- structured AI analysis through the existing reasoning router, with deterministic validation of every evidence ID and excerpt;
- transparent, versioned insight ranking across importance, relevance, confidence, evidence quality, novelty, recency, and bounded feedback;
- company profiles, evidence search, insight details, annotations, feedback, and versioned Markdown briefs.
- a durable cross-workflow operation ledger, with a sticky task bar on the legacy screens and an activity pill in the new header;
- an Issue Center whose counts are distinct current faults in active-company scope, with exact recovery links and immutable occurrence history;
- active/archive filtering that suspends archived-company collection while retaining and restoring prior source configuration;
- deterministic source discovery manifests, controlled source classes, canonical URL aliases, and idempotent scan/evidence linkage;
- manual, user-selected public archive snapshot recovery with original/snapshot provenance and stale-content labeling;
- passive annotations plus a separate explicit evidence-to-profile proposal and atomic human-review workflow.
- retry-aware company-profile extraction with a reserved provider fallback and an analysis-only recovery action that reuses immutable scan evidence.

Manual scans are **on-demand** and request-owned; the daily cron (see [Automation](#automation-monthly-cap-and-spend-visibility)) additionally refreshes own-domain recurring sources and scans due sources, regulators included, when a monthly cap is set. Durable operation records survive navigation and reconcile stale heartbeats, but there is no configured queue/workflow that makes manual tasks request-independent. The module also exposes an API-key-authenticated `POST /api/v1/competitive-intelligence/scans/due` endpoint for an external scheduler; the built-in cron does not call it.

Supported v1 evidence is bounded public HTTP(S) HTML/plain text plus user-submitted plain text. PDFs, presentations, images, audio/video, authenticated sources, social APIs, and large binary uploads are recorded as unsupported or review states. The current Sites project has no R2 binding, so large immutable originals remain a future D1-metadata/R2-bytes extension.

See [Competitive Intelligence architecture](docs/competitive-intelligence.md) for the schema, pipeline, ranking, security boundary, operations, and limitations.

## AI Cost Lab

AI Cost Lab is an internal dashboard for tracking the usage and cost of AI-powered applications. Its first project is PMM OS, but ingestion is based on a small normalized event contract and has no PMM OS business logic.

The product is designed to answer six practical questions: how much was spent, what caused it, which provider/model/workflow is expensive, which rate and formula were used, how trustworthy each total is, and what is failing or missing.

## What is included

- Overview with USD and SEK totals, budget progress, forecast, source breakdowns, freshness and alerts.
- Searchable usage ledger with event-level calculation details and raw provider usage metadata.
- Cost breakdowns and cost per successful operation.
- Effective-dated provider and rate inventory.
- Fixed tools and subscriptions, with optional development-cost exclusion.
- Visible issue diagnostics and a component-level `/api/health` endpoint.
- API-key authenticated `POST /api/v1/usage-events` endpoint.
- Fixed-point cost calculation, rate selection, exchange conversion and unresolved-cost handling.
- Server-side PMM OS client helper in `client/cost-lab.ts`.
- Shared, policy-versioned AI Reasoning Router with deterministic model selection, bounded retries, task feedback, and Cost Lab attempt telemetry.
- In-process D1 telemetry for every router attempt and billable OpenAI search-grounded discovery call, with idempotent repair of durable historical attempts.
- D1 relational schema, migration, seed data, unit tests and an ingestion integration test.

## Local setup

Requirements: Node.js 22.13 or later and a package manager compatible with the included package manifest.

1. Copy `.env.example` to `.env.local` and replace `INGESTION_API_KEY` with a long random value.
2. Install dependencies.
3. Start the development server. The `dev` command idempotently initializes the local D1 schema, AI router tables, and Cost Lab reference data before Vite starts.
4. Add real exchange-rate, budget, and subscription records for the connected PMM OS workspace; the project does not install sample financial configuration.
5. Use `scripts/seed.ts` only in a disposable local database when explicitly testing the ingestion path. Its generated events are demonstration data and are removed by the production cleanup migration.

The starter is configured for the Sites runtime and declares the logical D1 binding `DB` in `.openai/hosting.json`. Run `npm run db:local:setup` to initialize or repair the local D1 database without starting the development server. Deployed environments continue to receive the packaged migrations through Sites.

Migration `0006_competitive_intelligence_reliability.sql` is forward-only. After it is applied, `npm run db:ci:remediate` can idempotently project confirmed historical CI faults into the Issue Center, suspend sources belonging to archived companies, and reconstruct safe scan manifests/aliases. The remediation makes no network requests or paid provider calls.

Migration `0007_cost_lab_internal_telemetry.sql` is also forward-only. It adds dedicated provider-reported cost columns and idempotently projects durable `ai_task_attempts` into normalized `usage_events` using stable IDs of the form `{taskId}:{attemptNumber}:{attemptType}`. It preserves the router’s stored historical estimate, original completion timestamp, normalized usage, and privacy-safe diagnostics. Missing rates remain unresolved and create issues. Future gaps can be repaired with authenticated `POST /api/v1/usage-events/reconcile-router-attempts`.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `INGESTION_API_KEY` | External ingestion/API routes | Server-only shared key for external `POST /api/v1/usage-events` producers and protected repair/API routes; internal D1 telemetry does not use it |
| `COMPETITIVE_INTELLIGENCE_API_KEY` | CI scheduler API | Server-only key for `POST /api/v1/competitive-intelligence/scans/due`; falls back to `INGESTION_API_KEY` |
| `CI_REVIEW_STALE_AFTER_HOURS` | Optional | Marks awaiting-review tasks as stale after this many hours; defaults to 24 and is clamped to 1–720 |
| `FIRECRAWL_API_KEY` | CI collection when configured | Server-only Firecrawl credential; its presence enables Firecrawl as the primary page transport |
| `COMPETITIVE_INTELLIGENCE_FIRECRAWL_PROXY` | Optional | Firecrawl proxy mode: `basic`, `stealth`, `enhanced`, or `auto` (default) |
| `TAVILY_API_KEY` | CI company discovery when configured | Server-only Tavily credential; falls back to OpenAI web search when absent |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` | Optional | Browserless capture transport (selectable in Settings; escalation ladder); usage is recorded under its own provider |
| `GEMINI_API_KEY`, `GEMINI_BASE_URL`, `GEMINI_MODEL` | Optional | Free-tier Gemini adapter for economy tasks on public evidence; model defaults to `gemini-3.1-flash-lite` |
| `COST_LAB_URL` | Seed helper only | Base URL used by `scripts/seed.ts`; defaults to `http://localhost:3000` |
| `AI_ROUTER_API_KEY` | Router API only | Server-only key for `/api/v1/ai/tasks`; falls back to `INGESTION_API_KEY` |
| `COST_LAB_INGESTION_KEY` | External producers only | Optional server-only key used by a separate producer process with `client/cost-lab.ts`; not used by PMM OS internal telemetry |
| `OPENAI_API_KEY` | OpenAI execution | Server-only credential; registers OpenAI and its default reasoning profile |
| `ANTHROPIC_API_KEY` | Anthropic execution | Server-only credential; registers Anthropic and its default reasoning profile |
| `OPENAI_MODEL`, `ANTHROPIC_MODEL` | Optional | Override the default `gpt-6.1-terra` and `claude-sonnet-5-5` model IDs |
| `OPENAI_SEARCH_MODEL` | Optional | Search-capable Responses API model used when a company homepage cannot be collected and for targeted fact discovery; falls back to `OPENAI_MODEL` |
| `OPENAI_SEARCH_TIMEOUT_MS` | Optional | Deadline for CI search-grounded discovery; defaults to 120 seconds and accepts 10–300 seconds |
| `AI_ROUTER_*` model variables | Router execution only | Environment-driven model IDs, cost inputs, and operational expectations |

Never place ingestion or provider keys in browser code. Local credentials belong
in ignored `.env.local`; hosted credentials belong in the Sites runtime settings.

See [AI Reasoning Router](docs/ai-reasoning-router.md) for module integration, policy behavior, provider extension points, feedback, diagnostics, and privacy boundaries.

## Database and seed process

The Sites deployment uses one Cloudflare D1 database because that is the platform-native persistent relational store. The schema mirrors a conventional PostgreSQL design and keeps database access behind a small repository boundary, so a Supabase/PostgreSQL adapter can replace D1 without changing the normalized event contract or calculation service.

The migration creates:

- `projects`
- `providers`
- `models`
- `rate_versions`
- `usage_events`
- `subscriptions`
- `exchange_rates`
- `budgets`
- `issues`

`db/seed.sql` creates project/provider/model reference data and audited rate rows. It intentionally does not create a sample budget, exchange rate, subscription, or usage total. `scripts/seed.ts` is limited to disposable local testing and calls the ingestion endpoint with generated examples.

## How calculations work

All money is stored as integer millionths of the currency unit. Ordinary floating-point values are never stored as financial totals.

Token components use:

```text
token quantity ÷ 1,000,000 × rate per million tokens
```

Fixed units use:

```text
quantity × per-unit rate
```

The centralized service returns component subtotals, total USD, total SEK, the exchange rate, a human-readable formula, warnings and calculation status. If SEK conversion is unavailable, the USD amount is retained and the conversion is marked unresolved.

## Rate versioning

Rates have `effective_from` and optional `effective_to` dates. Ingestion selects the newest version effective on or before the event timestamp. Historical usage keeps its `rate_version_id`; editing a price should create a new rate version instead of overwriting history.

Each rate also records source URL or note, source type, last verification date and status. Active seeded model rates are verified against their official provider pricing pages. Firecrawl and Tavily usage credits are tracked with a temporary zero monetary valuation so Cost Lab can prioritize tokens and provider-native usage units until audited prices are configured.

## PMM OS integration

PMM OS provider operations use an in-process D1 sink. Each router attempt is first retained in `ai_task_attempts`, then normalized through the same `ingestUsageEvent()` validation/calculation service used by the public ingestion contract. This path has no same-application HTTP request and does not depend on `COST_LAB_URL`, `COST_LAB_INGESTION_KEY`, or `INGESTION_API_KEY`. OpenAI search-grounded company discovery also reports normalized token, reasoning, cached-input, search-call, request-ID, and scan/trace context through this sink, including a partial event when a billable response later fails citation/content validation.

Use `createCostLabClient` only from a genuinely separate server-side producer. For example:

```ts
const costLab = createCostLabClient({
  endpoint: process.env.COST_LAB_URL!,
  apiKey: process.env.COST_LAB_INGESTION_KEY!,
  timeoutMs: 2_000,
  retries: 1,
});

void costLab.trackUsage({
  project: "pmm-os",
  module: "competitor-intelligence",
  workflow: "daily-competitor-scan",
  task: "classify-page-change",
  provider: "openai",
  model: response.model,
  usage: response.usage,
  status: "success",
  latencyMs,
  traceId,
});
```

External tracking is intentionally best-effort: it has a short timeout, one limited retry, structured failure logging and a clear result. Internal D1 telemetry is also non-blocking from the AI task’s perspective, but every failure is logged structurally and remains detectable as an unmapped durable router attempt.

Example API request:

```http
POST /api/v1/usage-events
Content-Type: application/json
X-API-Key: <server-only-key>
```

The response contains `event_id`, `calculation_status` and `duplicate`.

## Inspecting failures

Start with the Issues page. It shows the likely cause, affected provider/workflow/event, suggested action and expandable technical details. Open the affected event to inspect its normalized fields, warnings, rate and calculation formula. `/api/health` reports database reachability, external-ingestion readiness, and `cost_lab_telemetry` separately, including total/recent attempts and events, the unmapped-attempt count, latest timestamps, and internal-sink status. A split ledger is degraded even while D1 is reachable. Structured server logs include request ID, trace ID, route, provider, model, workflow, status and error code, but never API keys, prompts or outputs.

### Runtime performance logs

Overview loaders, shared shell health, selected API endpoints, and their database queries emit one-line JSON records with `event: "pmm_os.runtime"`. Each record includes a `kind` (`page`, `endpoint`, or `db_query`), operation name, status, and `duration_ms`; failures also include a safe error message. Cloudflare observability persistence is enabled in the Worker configuration, so deployed records can be filtered by that event name in Workers Logs. For a live JSON stream, run `npm run monitor:tail` while authenticated with Wrangler. During local development, the same records appear in the development server output.

## Tests

The test suite covers:

- payload validation;
- ingestion authentication;
- duplicate detection;
- effective-date rate selection;
- token and fixed-unit calculations;
- USD-to-SEK conversion;
- missing-rate and unknown-model behavior;
- issue creation;
- an integration path from ingestion through rate lookup, calculation and storage to a dashboard-ready row.
- internal router capture without Cost Lab URL/key configuration and idempotent event IDs;
- historical attempt normalization, split-ledger health, cached-token accounting, provider-reported semantics, and telemetry privacy;
- billable OpenAI web-search capture even when downstream cited-output validation fails;
- a repository check that confines paid provider fetches to routed adapters or the instrumented search wrapper.

Run the test script from `package.json`.

## Known limitations

- The deployed Sites build uses D1 rather than PostgreSQL/Supabase.
- Dashboard authentication is provided by the private Sites access policy; there is no app-owned role system.
- Provider invoice reconciliation is not implemented. Cost Lab operational totals are internal estimates, not invoice totals.
- Exchange rates and most provider rates are entered or verified manually.
- Alert delivery is in-app only.
- The month-end forecast is a simple run-rate projection.
- Provider imports are not scheduled in this MVP.
- Prompt and response bodies are not stored.

## Sensible next improvements

1. Add a Supabase/PostgreSQL repository adapter if the product moves off Sites or needs external SQL access.
2. Add scheduled, reviewable exchange-rate and provider-rate imports.
3. Add provider organization usage/cost imports and invoice reconciliation while keeping estimated, provider-reported, and confirmed totals separate.
4. Persist editable dashboard settings and issue status changes through authenticated server actions.
5. Add richer trend comparison and configurable workflow cost expectations.
