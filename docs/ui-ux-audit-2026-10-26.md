# PMM OS: UI, UX and workflow audit

Date: 2026-10-26

Branch: `audit/ui-ux-app-flows`

Source baseline: `dc5addd9bdf80e383c72923dc69716b7fd8d13f7` (main)

## Executive assessment

The app has substantial evidence-preservation and review capabilities, but its interaction model does not yet make those capabilities a coherent, predictable workflow.

The biggest problem is **trust in what a view or action actually covers**:

- A company filter does not mean the same thing across views.
- Expanding scope can leave a hidden source selection behind.
- Chat advertises hundreds of statements but silently uses at most 120.
- Old, source-free briefings can appear under "ready" stakeholder outputs.
- Changing positioning axes can give existing coordinates a new meaning.
- A button labelled manual review can initiate an AI title-generation request.

There is also a gap between the app's collection capabilities and its decision-making outputs. In the audited production account there were 18 Files, 494 Statements, accepted Signals, company knowledge, and two composed company dossiers, while Context showed no Thinking points and the Timeline had no accepted events. Those are not necessarily processing failures: these are different objects with different prerequisites. The UI does not sufficiently explain or connect them.

**Recommendation:** fix scope, coverage and output-readiness contracts while building a clear "collect -> prepare -> explore -> review -> use" journey. AI should help with cleanup, explicit gap-filling search, reading and understanding text, and proposing statements and dated events; reviewed outputs, not generation volume, define success.

### Product decisions incorporated in this revision

The following decisions supersede conflicting remedies in the original audit. They describe the target product, not behavior already implemented or verified.

| Decision | Required end state |
| --- | --- |
| Simplify the top filter | Remove "Competitors only". Show the All state when unrestricted; when one or more companies are selected, replace that action's label with "Reset to all". Keep individual/multiple-company selection. |
| Remove market-dossier export | Remove the "Export market dossier" button and its associated entry points. Do not replace it with another aggregate export or spend work fixing that removed export's Timeline. Retain company dossiers and stakeholder briefings; their readiness defects still need fixing. |
| Move Regulators into Dataset | Add a Regulators tab alongside Files, Companies and Personas; retain the existing Sources tab. Remove the standalone Regulators menu item. Preserve regulator setup, capture, cadence, update triage and history. |
| Connect regulatory knowledge | Regulatory source facts/Statements and reviewed Signals must be available in the corresponding Exploration views; accepted dated events belong in Context -> Timeline. Source management does not require its own top-level knowledge silo. |
| Make AI assistance task-oriented | Support deterministic/manual preparation, optional AI cleanup, explicit search to fill gaps, and cited text understanding. Chat should suggest dated events and other time-bound entries as Timeline candidates, with review and creation available from chat. |

Implementation defaults proposed below (not additional claims about current behavior): hide company controls on shared/global surfaces, keep regulatory market context separately labelled from the selected company subset, and never auto-accept an AI event. These defaults make the requested flow concrete without requiring a new navigation taxonomy or a new event database.

## Method, evidence and limits

### What was checked

- Authenticated production at `https://app.pmm.zone`, using the user's shared browser session and real records.
- Desktop at 1440 x 1000 and a mobile viewport at 390 x 844.
- Dataset: Files, Companies, Sources/register, Coverage and Personas.
- Exploration: Statements, Evidence, Signals, filters, source selection and chat scope.
- Context: Overview, positioning, matrix, buying-stage coverage, Timeline and Dossiers.
- Onboarding, including the embedded Context step.
- Regulators, update filters, company management and recovery links.
- Company Profile, Sources/Dossier implementation and representative live company detail.
- Representative evidence detail, stakeholder briefing and persona/source detail.
- Issue Center, activity indicator, Dashboards and Settings/Email capture.
- Source inspection of related handlers, services, repositories, shared controls and secondary detail pages.

### Evidence labels

- **L+C:** reproduced or observed in production and explained by source.
- **C:** confirmed implementation path; no mutating or failure-injection reproduction in production.
- **D:** design recommendation, not a demonstrated malfunction.

Severity:

- **P1:** wrong or materially misleading decision context, coverage, output meaning or AI consent.
- **P2:** broken/dead-end workflow, recovery, accessibility or important usability obstruction.
- **P3:** clarity, discoverability or feedback issue with a reasonable workaround.
- No P0 outage was established.

No scans, AI requests, imports, form submissions, review decisions, archive/delete actions, or deployment were intentionally triggered. Navigation, local filters and opening the export dialog were exercised. Normal page GETs/polling may perform the app's existing bookkeeping; this was not a database-level read-only session.

The most recent successful production deployment found in GitHub Actions was `598b3a2` on 2026-10-22. Main additionally contains #92, concerning LinkedIn snippets and robots redirects. Production observations and main-source findings are identified separately rather than assuming the two deployments are identical.

This is a comprehensive audit of the inspected surfaces, not a guarantee that every record, browser, permission state, provider failure or generated output is defect-free. Mutating workflows were traced in code rather than executed against production. No cross-account access test or formal security review was performed.

## Intended product journey

| User goal | Entry point | Required connection | Definition of success |
| --- | --- | --- | --- |
| Define my market | Setup / Companies | Own company -> confirmed competitors -> source choices | I know what is tracked, and what is not |
| Add market material | Files / Sources / Email capture | Capture -> company assignment -> original and readable text | I can find the material and understand its state |
| Track regulatory material | Dataset -> Regulators | Configure/capture/triage -> cited facts -> regulatory event candidates | I manage sources once and use their knowledge in Exploration and Context |
| Prepare usable evidence | Files / review | Deterministic cleanup or optional AI assistance -> inspect changes -> save | Original material stays intact and accepted corrections are visible downstream |
| Trust what was extracted | Review | Exact excerpts -> accept/edit/reject -> visible destination | I know which knowledge changed and why |
| Explore a question | Statements / Signals / chat | Explicit coverage -> cited answer -> explicit search if evidence is missing | I know what was read, what is unsupported and what a search would add |
| Build a timeline | Chat / Context -> Timeline | Dated passage -> candidate -> accept/edit/reject -> saved event | I can create a cited event from chat and open it on the same Context Timeline |
| Understand competitors | Company / Context | Reviewed signals, company knowledge, events and insights | I can distinguish facts, interpretations, dates and my own notes |
| Make a decision | Context / company dossiers / briefings | Readiness -> current cited output -> recommended follow-up | I can use current knowledge without an aggregate market-dossier export |
| Maintain the system | Activity / Issues / Settings | Current state -> exact record -> safe recovery | I can resolve work without hunting through unrelated views |

## Finding index

The 40 original findings below contain 6 P1, 28 P2 and 6 P3 items. Conditional/failure-path findings are explicitly marked C, not presented as observed production incidents. Observations remain historical evidence; remedies now follow the decisions above. UX-23's target resolution is removal of the affected feature, not repair. WF-01 through WF-03 define requested new workflow requirements and are not additional observed defects.

| ID | Priority | Evidence | Finding |
| --- | --- | --- | --- |
| UX-01 | P1 | L+C | Retire the inconsistent "Competitors only" mode |
| UX-02 | P1 | L+C | Expanding company scope leaves Statements using the previous source selection |
| UX-03 | P1 | L+C | Chat silently truncates the scope it advertises |
| UX-04 | P1 | L+C | Source-free, superseded briefings can appear ready |
| UX-05 | P1 | C | Changing positioning axes reinterprets existing placements |
| UX-06 | P1 | C | Manual review silently initiates AI title generation |
| UX-07 | P2 | L+C | Company "All insights" loses the company restriction |
| UX-08 | P2 | C | Detail/back navigation drops scope, filters and origin |
| UX-09 | P2 | L+C | Global scope controls imply filtering on unfiltered surfaces |
| UX-10 | P2 | C | Limits are applied before scope/exclusion, hiding eligible records |
| UX-11 | P2 | L+C | The review indicator leads to a table with no review action |
| UX-12 | P2 | L+C | Mobile navigation becomes a tall, uneven control panel |
| UX-13 | P2 | L+C | Files causes page-level horizontal overflow on mobile |
| UX-14 | P2 | L+C | File preview cannot be opened through its row by keyboard |
| UX-15 | P2 | L+C | "Clear filters" does not clear sentiment |
| UX-16 | P2 | L+C | "Converted" obscures what processing has and has not happened |
| UX-17 | P2 | C | Email import breaks the advertised confirmation/counting contract |
| UX-18 | P2 | L+C | Email setup has no visible arrival-to-import/review handoff |
| UX-19 | P2 | L+C | Discovered sources form a large read-only list without a direct decision path |
| UX-20 | P2 | L+C | Manual-source recovery points at a missing anchor |
| UX-21 | P2 | L+C | Onboarding remains mandatory-looking until an event exists |
| UX-22 | P2 | C | Position suggestions use a broader company set than the displayed map |
| UX-23 | P2 | L+C | Remove market-dossier export rather than repair its divergent Timeline |
| UX-24 | P2 | C | Persona identity fields cannot be corrected after creation |
| UX-25 | P2 | L+C | Customer Journey and buying-stage classification use unconnected stage systems |
| UX-26 | P2 | L+C | Persona review counts mix pending updates and validation work |
| UX-27 | P2 | C | Email settings read failures masquerade as first-run setup |
| UX-28 | P2 | C | Failed guide delivery can become permanently "already sent" |
| UX-29 | P2 | C | Quota settings disappear on a service failure |
| UX-30 | P2 | C | Failed positioning saves leave unsaved positions on screen |
| UX-31 | P2 | C | Keyboard users cannot make an initial map placement |
| UX-32 | P2 | C | Source preview can claim an original is not stored despite a retained asset |
| UX-33 | P2 | C | Daily spend values have no accessible data equivalent |
| UX-34 | P2 | C | Activity polling errors look like no work is active |
| UX-35 | P3 | C | Campaign hooks omit the evidence/insight navigation they already have data for |
| UX-36 | P3 | L+C | File names and underlying evidence titles can diverge |
| UX-37 | P3 | L+C | Dashboard names and period descriptions expose implementation rather than meaning |
| UX-38 | P3 | C | Shared tab/radio controls have incomplete keyboard semantics |
| UX-39 | P3 | C | Resend verification has no successful-action feedback |
| UX-40 | P3 | L+C | Product vocabulary and empty states do not explain how outputs connect |

## Detailed findings

### UX-01. Retire "Competitors only" and define the reset contract

**P1 | L+C | High confidence**

- **Observed:** `/exploration?tab=evidence&scope=others` still showed Vicosight, the Self company, with 9 versions. Both All and Competitors only showed the same 51 matching evidence versions. Companies correctly excluded Self.
- **Cause:** Evidence builds its scope-company objects without `self`; the scope helper therefore treats every company as an "other".
- **Sources:** [EvidenceTab](../app/(rail)/exploration/page.tsx#L101), [scopeIds](../lib/scope.ts#L28).
- **Decision / end state:** remove this mode rather than repair and keep it. The top filter has unrestricted All and an explicit company subset. In subset state its reset action reads "Reset to all"; activating it removes the company restriction. Selecting the last remaining company off also returns to All.
- **Implementation:** share typed identities and one scope parser/serializer across consumers. Migrate legacy `scope=others` URLs to an explicit list of the same currently eligible non-Self companies, replace the URL, and show a one-time explanation. Do not silently widen old saved links to All; an empty legacy match must show an explicit no-match/reset state.
- **Acceptance:** no control offers "Competitors only". One/multiple-company selection, reset, reload and browser back/forward agree across views. Reset clears company scope, not unrelated local filters; any remaining restriction is visible. The old Evidence identity omission must not recur in legacy conversion.

### UX-02. Expanding company scope retains an invisible source restriction

**P1 | L+C | High confidence**

- **Reproduction:** open Statements scoped to Lucanet, then click the original All action in the header. Production changed from `Sources (2/2)` to `Sources (2/18)` and retained only 59 statements. A fresh unfiltered load showed 494.
- **Cause:** `enabled` is initialized from source props once; client navigation updates props without reconciling that selection.
- **Source:** [StatementsWorkbench](../components/rail/statements-workbench.tsx#L33).
- **Fix / end state:** distinguish explicit user exclusions from default "all eligible sources" mode and reconcile selection when scope changes. "Reset to all" expands company scope and includes newly eligible sources in default mode. A deliberate source subset may remain only with a visible "Selected sources" restriction and its own reset.
- **Acceptance:** reproduce subset -> Reset to all through client navigation: default source mode reaches the same count as a fresh All load under identical local filters. Test contraction, expansion, removed sources and explicit source exclusions; the answer coverage must follow the resulting selection.

### UX-03. Chat silently uses fewer statements than the UI advertises

**P1 | L+C | High confidence**

- **Observed:** Statements offered 494 statements in the live account; the chat coverage display derives its count from that full pool.
- **Cause:** the request handler slices supplied IDs to 120 and the answering service also caps input at 120. Neither exposes the effective subset to the user.
- **Sources:** [chat coverage and request](../components/rail/statements-workbench.tsx#L62), [chat endpoint](../app/api/v1/competitive-intelligence/chat/route.ts#L19), [MAX_CHAT_STATEMENTS](../lib/competitive-intelligence/evidence-chat.ts#L9).
- **Consequence:** a cross-company question can silently exclude later companies or sources while appearing to cover everything.
- **Fix / acceptance:** expose eligible and included counts, selection strategy, excluded companies and any truncation before sending and alongside the answer/candidates. Add a 121+ statement test with the relevant evidence beyond position 120. Bounded retrieval is appropriate; undisclosed scope loss is not. Event suggestions must cite only text actually read. A missing answer offers explicit "Search for missing information", not an uncited guess or silent web search; see WF-02/WF-03.

### UX-04. Source-free, superseded briefings can appear ready

**P1 | L+C | High confidence**

- **Observed:** Context listed a Lucanet stakeholder briefing dated Aug 31. Its live page said no completed insights, analysis pending, and no source URLs. The archive showed superseded briefs.
- **Cause:** readiness is inferred from a title suffix; Context chooses the first per-company brief without requiring active status, and the briefing page falls back to the first record if none is active.
- **Sources:** [isBriefNotReady](../lib/competitive-intelligence/stakeholder-brief.ts#L5), [BriefsSection](../app/(rail)/context/page.tsx#L315), [CompanyBriefingPage](../app/(rail)/competitive-intelligence/companies/[companyId]/briefing/page.tsx#L30).
- **Fix / acceptance:** use structured readiness/status/provenance, including legacy records. Superseded or insufficient outputs belong in history, not the ready list. A placeholder with a normal-looking title must fail readiness. Show age and a concrete way to resolve missing inputs.

### UX-05. Changing map axes reinterprets existing positions

**P1 | C | High confidence**

- **Path:** place companies on one axis pair, then use a different pair. Selection updates axis labels/slugs, while placements remain company-based coordinates without an axis-pair identity.
- **Consequence:** a saved view can appear to make a new competitive claim that the user never placed or accepted.
- **Sources:** [selectAxes](../lib/competitive-intelligence/positioning-service.ts#L132), [saveSelection](../lib/competitive-intelligence/positioning-repository.ts#L70), [placement loading](../lib/competitive-intelligence/context-data.ts#L38), [PositioningMap](../components/rail/context-panels.tsx#L39).
- **Fix / acceptance:** retain positions by axis pair or explicitly reset/invalidate them after confirmation. Also reconcile free-form "Edit axes" with the rubric-backed selector: a relabelled map must not pretend its scores use a different rubric. Test swap, replacement and return to the original axes.

### UX-06. "Review manually" initiates an undisclosed AI step

**P1 | C | High confidence**

- **Path:** import captured emails requiring review, choose "Review N manually". `continueTriage` calls the AI titles endpoint before opening the review queue.
- **Consequence:** a manual-review action sends, or attempts to send, document text for AI naming without explaining that step, its coverage or its fallback. The settings disclosure describes analysis as explicitly run.
- **Sources:** [continueTriage](../components/rail/files-workbench.tsx#L539), [titles endpoint](../app/api/v1/competitive-intelligence/files/titles/route.ts#L7), [titleFiles](../lib/dataset-file-titles.ts#L49), [capture disclosure](../components/rail/email-intake-settings.tsx#L106).
- **Fix / end state:** make manual review deterministic by default. Offer separate task-labelled assistance such as "Suggest titles" or "Clean up text", with the affected material and provider/cost policy disclosed before the request. Show proposed changes for approval; preserve the original and permit continued manual work if assistance fails.
- **Acceptance:** no provider request occurs on the purely manual path. AI output never silently overwrites source text, company assignment or a saved title. A provider failure is explicit and retryable, not reported as successful cleanup. AI is useful assistance, not a hidden prerequisite; see WF-02. No live provider request was made during this audit.

### UX-07. Company "All insights" does not open that company's insights

**P2 | L+C | High confidence**

- **Reproduction:** on Lucanet, follow `/competitive-intelligence/insights?company=<id>`. Production lands at `/context` without company restriction.
- **Cause:** the legacy redirect does not map `company` to the new `scope`, and Context does not consume the old filter.
- **Sources:** [company link](../app/(rail)/competitive-intelligence/companies/[companyId]/page.tsx#L341), [redirects](../next.config.ts#L19), [ContextPage](../app/(rail)/context/page.tsx#L61).
- **Fix / acceptance:** link directly to a supported company-scoped destination and map legacy query semantics. Follow the actual link in a browser test and assert the selected company and visible results.

### UX-08. Detail and return navigation drops the user's working context

**P2 | C | High confidence**

- **Path:** filter Evidence by company/category/query, open a record, then use "Evidence library". The back link is hard-coded. Company tabs/links similarly omit scope and list filters.
- **Consequence:** users repeatedly reconstruct the comparison they were making; the header can also revert to All while a single-company record is open.
- **Sources:** [evidence back link](../app/(rail)/competitive-intelligence/evidence/[evidenceId]/page.tsx#L59), [company tabs](../app/(rail)/competitive-intelligence/companies/[companyId]/page.tsx#L129), [insight back link](../app/(rail)/competitive-intelligence/insights/[insightId]/page.tsx#L31).
- **Fix / acceptance:** preserve a validated local return context and relevant scope through list -> detail -> related detail -> back. Do not use unconstrained external return URLs. Verify query, archive state, tab and company scope survive.

### UX-09. The global scope control does not have a global contract

**P2 | L+C | High confidence**

- **Observed/source:** Regulators deliberately ignores competitor scope; dashboards preserve its URL parameter but do not pass it to data loaders; Personas is shared; manual Thinking points are also loaded globally.
- **Consequence:** the same prominent selected company can imply a restriction that does not apply to the current panel or to a workspace-wide edit.
- **Sources:** [RailShell](../components/rail/rail-shell.tsx#L132), [Regulators workspace (moved into Dataset by A03)](../app/(rail)/dataset/regulators-tab.tsx), [DashboardsPage](../app/(rail)/dashboards/page.tsx#L36), [Context data](../lib/competitive-intelligence/context-data.ts#L55).
- **Fix / end state:** company subsets govern company-owned Files, Statements, Evidence, Signals and Context comparisons. Dataset -> Regulators uses its own regulator/jurisdiction/status filters and an "All regulators" label, not an apparently active competitor filter. Shared Personas, Settings and workspace operations must not display a misleading company filter.
- **Regulatory context contract:** show regulatory material in clearly labelled Exploration groups and Context's market-context lane. A company subset alone is not evidence of regulatory applicability. Keep market context separately labelled with an explicit include/hide control; do not duplicate a regulation into every company's lane or claim it applies to them without a reviewed relation.
- **Acceptance:** each surface announces the effective company scope or its global/regulatory exception. Changing a company subset never silently changes a regulator's triage state. Label global notes as global, or associate them with companies. WF-01 defines the cross-tab handoff.

### UX-10. Retrieval limits hide eligible records before scope is applied

**P2 | C | High confidence; scale-dependent**

- **Cause:** Statements fetches 60 sources before company filtering; Evidence fetches 100; Context fetches 100 insights/evidence before scope filtering. Files limits globally and removes discovery records afterward. None offers pagination/completeness status.
- **Consequence:** a company with older material can look empty because other companies used the result budget. Search/result totals describe the loaded subset as if complete.
- **Sources:** [Statements/Evidence loading](../app/(rail)/exploration/page.tsx#L72), [Context loading](../lib/competitive-intelligence/context-data.ts#L29), [listDatasetFiles](../lib/competitive-intelligence/repository.ts#L827), [listStatementSources](../lib/competitive-intelligence/repository.ts#L863).
- **Fix / acceptance:** push scope/exclusions into the query before limits, add pagination, and disclose subset/total counts. Test more than 60 sources and 100 evidence items with the selected company's matching record beyond the global cutoff. Use SQL-backed or integration coverage.

### UX-11. "To review" leads to a non-actionable operations table

**P2 | L+C | High confidence**

- **Observed:** the header's "2 to review" opened Dashboards -> Operations. The table displayed awaiting-review rows but no company/review/result links.
- **Cause:** the activity pill links to the operations view, which converts each record to plain strings despite operations having result routes. Issue Center has a separate actionable review list.
- **Sources:** [ActivityIndicator](../components/rail/activity-indicator.tsx#L43), [OperationsView](../app/(rail)/dashboards/page.tsx#L142), [actionable review list](../app/(rail)/competitive-intelligence/issues/page.tsx#L90).
- **Fix / acceptance:** link the review count directly to current actionable reviews, and add "Review"/"Open result"/"Resolve" per operation. Clearly separate current active work from historical and archived-company operations. A user must reach the exact pending record in one additional click.

### UX-12. Mobile navigation occupies about a quarter of the viewport

**P2 | L+C | High confidence**

- **Measured:** at 390 x 844, the fixed navigation was approximately 207px tall. The main four links stretched vertically while Dashboards, theme and Settings stacked in a last column.
- **Consequence:** the bar covers content well beyond the shell's 80px bottom padding and makes navigation uneven.
- **Source:** [RailNav](../components/rail/rail-shell.tsx#L111), [shell padding](../components/rail/rail-shell.tsx#L136).
- **Fix / acceptance:** provide one compact bottom-navigation row with secondary destinations in More/Settings. Match content padding to the actual bar plus safe-area inset. At 320, 390 and 768px, all destinations and the final actionable content must remain reachable and unobscured.

### UX-13. Files overflows the mobile page horizontally

**P2 | L+C | High confidence**

- **Measured:** on a 390px viewport, body scroll width was 694px. Files and Preview cards grew to 678px despite a 358px grid. The file table's inner scroll container did not constrain the grid item's intrinsic width.
- **Source:** [Files grid/cards](../components/rail/files-workbench.tsx#L716).
- **Fix / acceptance:** constrain grid tracks/items and keep horizontal scrolling inside the table; consider a mobile list and a separate preview. Assert `document.body.scrollWidth <= window.innerWidth` at mobile sizes, with long filenames and multiple labels.

### UX-14. File preview is not keyboard-operable from the file row

**P2 | L+C | High confidence**

- **Observed/source:** rows open previews through `<tr onClick>` without a focusable file link/button or keyboard handler. Checkboxes, labels and Dismiss are reachable, but do not open the preview.
- **Source:** [file row](../components/rail/files-workbench.tsx#L754).
- **Fix / acceptance:** make the filename a genuine link/button with an accessible name and visible focus. Keyboard-only users must open each file, switch preview tabs and return without interacting with labels or Dismiss.

### UX-15. "Clear filters" leaves sentiment active

**P2 | L+C | High confidence**

- **Reproduced:** choose Mixed, enter a nonmatching search, click Clear filters. Sentiment remained `mixed` and the repository stayed at 0 statements.
- **Cause:** reset clears theme, query and sources, but not `sentimentFilter`.
- **Source:** [reset handler](../components/rail/statements-workbench.tsx#L218).
- **Fix / acceptance:** reset every local filter covered by the button's label. Test each filter independently and all together; clearing must restore the intended unfiltered statement count.

### UX-16. "Converted" is not a useful end-to-end processing state

**P2 | L+C | High confidence**

- **Observed:** Files displayed Converted, while downstream surfaces distinguished not processed, deterministic completed, unanalysed sentiment and missing insights/stages.
- **Cause:** Files derives its status from the latest processing run and treats all states except failed/running/pending as Converted, including unresolved or no run.
- **Sources:** [listDatasetFiles status mapping](../lib/competitive-intelligence/repository.ts#L845), [File status rendering](../components/rail/files-workbench.tsx#L775).
- **Fix / acceptance:** distinguish source stored, text ready, review needed, analysis unresolved and ready outputs. Conversion is not intelligence completion. Each state must identify what is safe, what is missing and the relevant next action; an unresolved run must not appear fully successful.

### UX-17. Captured-email import has a different confirmation/counting contract

**P2 | C | High confidence**

- **Path:** Files promises company/label confirmation before material joins the dataset. Captured-email import instead auto-adds records with a detected/confirmed company; only ambiguous/duplicate records enter review.
- **Also:** already-imported emails remain listable and return `status: imported`, so the client can count previously existing records as newly imported.
- **Sources:** [Files promise/import loop](../components/rail/files-workbench.tsx#L420), [import listing and idempotency](../lib/dataset-files-import.ts#L20), [automatic capture](../lib/dataset-files-import.ts#L79).
- **Fix / acceptance:** either confirm before importing or clearly offer "Import automatically matched emails" with a preview and explain exceptions. Return separate added/already-present/review/failed counts. A repeat import must report zero new files.

### UX-18. Email capture lacks an arrival-to-review handoff

**P2 | L+C | High confidence**

- **Observed:** Email capture promises forwarded material becomes searchable evidence. The dataset needs an explicit Import captured emails action; there is no visible captured-inbox/pending-import count on arrival.
- **Consequence:** users cannot distinguish "not received", "received but not imported", "needs review" and "already in evidence". The zero file-attention badge does not answer that question.
- **Sources:** [capture promise](../components/rail/email-intake-settings.tsx#L80), [manual import entry point](../components/rail/files-workbench.tsx#L684), [file attention](../app/(rail)/dataset/page.tsx#L74), [legacy inbox redirect](../next.config.ts#L26).
- **Fix / acceptance:** show account-scoped received/pending/review/error states and link Settings -> received email -> imported evidence. Test a newly received but unimported email, a duplicate, an unmatched company and an import failure.

### UX-19. Discovered sources lack a direct decision path

**P2 | L+C | High confidence**

- **Observed:** the Source register mixed 6 configured sources with 210 discovered candidates. Candidates were read-only and had no Capture/Monitor/Ignore action. The "Configured sources" view label also included those candidates.
- **Sources:** [SourcesTab](../app/(rail)/dataset/page.tsx#L241), [candidate row/actions](../components/rail/source-register-table.tsx#L20).
- **Fix / acceptance:** separate configured vs discovered, add search/company/class/state filters, and provide a safe promotion/ignore flow or a direct link to the exact class decision. Do not equate "discovered" with "monitored". A user must be able to turn a selected candidate into a configured source without copying a URL and rediscovering the setup flow.

### UX-20. "How to add it manually" points to a missing destination

**P2 | L+C | High confidence**

- **Reproduced:** the onboarding recovery URL `/competitive-intelligence/companies/<id>#sources` opened Profile; no `#sources` element or Source register existed in that document.
- **Cause:** Sources moved to a company tab; this recovery link retained an old anchor.
- **Sources:** [recovery link](../components/rail/onboarding/source-checklist-step.tsx#L135), [company tabs](../app/(rail)/competitive-intelligence/companies/[companyId]/page.tsx#L129).
- **Fix / acceptance:** target `?tab=sources` and a real source-entry element. Exercise the actual recovery link in an end-to-end navigation test.

### UX-21. Setup remains unfinished until an event is accepted

**P2 | L+C | High confidence**

- **Observed:** the populated account remained at 4 of 5 setup steps despite extensive evidence and accepted signals. The final step embedded an empty Timeline and offered no Finish/Skip-for-now action.
- **Cause:** completion requires at least one accepted event; the checklist persists on Dataset and Context until all checks pass.
- **Sources:** [onboarding status](../lib/competitive-intelligence/onboarding.ts#L361), [checklist](../components/rail/onboarding/checklist-card.tsx#L10), [final panel](../app/(rail)/onboarding/page.tsx#L155), [stepper footer](../components/rail/onboarding/stepper.tsx#L58).
- **Fix / acceptance:** distinguish essential configuration from optional enrichment. Offer "Finish setup" with explicit gaps and a later enrichment checklist. The optional Timeline step links to "Find dated events in my material" and manual entry; chat candidates flow to the same review model. Setup completion must not require accepting an event or invoking AI. A user with no relevant dated event must not be encouraged to invent one.

### UX-22. Positioning suggestions do not follow the displayed scope

**P2 | C | High confidence**

- **Cause:** Context filters map companies via matrix scope, but calls positioning `state()` without scope. The panel's missing-evidence and review lists use every active competitor; Suggest positions also has no visible selected-company contract.
- **Sources:** [Context positioning load](../app/(rail)/context/page.tsx#L121), [mapCompanies/state](../lib/competitive-intelligence/positioning-service.ts#L71), [PositioningPanel](../components/rail/positioning-panel.tsx#L28).
- **Fix / acceptance:** scope assessment, review and generation consistently, or explicitly label these actions workspace-wide. Under one-company scope, no other company should silently enter a scoped run or its review list.

### UX-23. Remove market-dossier export and its divergent Timeline

**P2 | L+C | High confidence**

- **Observed:** the export dialog offers Timeline while Context Timeline displays reviewed events, signals and optional evidence dates.
- **Cause:** export data still populates `timeline` from evidence retrieval/publication dates and renders those as Timeline. It does not export the reviewed event timeline.
- **Sources:** the former `components/rail/dossier-dialog.tsx`, aggregate API and `lib/competitive-intelligence/dossier.ts` serializer were removed by A04; [retained Context data](../lib/competitive-intelligence/context-data.ts) and [absence/retained-download regressions](../tests/context-dossier.test.ts).
- **Decision / end state:** remove "Export market dossier" and the associated aggregate-export dialog/entry points. Do not implement the previously suggested export repair or replacement export. Context Timeline remains the canonical reviewed-event view.
- **Implementation:** inspect callers before deleting dialog, serializer, API or export-only data assembly. Remove code only used by this feature; preserve shared company-dossier, stakeholder-briefing and Timeline functionality. Retire feature-specific routes explicitly rather than leaving broken links or a hidden active UI.
- **Acceptance:** no primary, overflow, mobile or empty-state action opens market-dossier export. Existing event display, company dossiers and briefings still work. Export-only tests are removed/replaced with absence and retained-feature regression tests; evidence dates remain distinguishable from accepted events in Context.

### UX-24. Persona core fields cannot be corrected after creation

**P2 | C | High confidence**

- **Path:** create a persona with an incorrect title, role group, summary, buying roles or segment. Detail supports knowledge proposals, not editing the persona definition. The API supports proposal/decision flows rather than these corrections.
- **Sources:** [creation](../components/persona-library.tsx#L20), [detail actions](../components/persona-detail.tsx#L39), [persona API](../app/api/v1/personas/[personaId]/route.ts).
- **Fix / acceptance:** add revision-safe identity/context editing and a duplicate/archive policy. Users must correct every creation field without creating a second persona, with revision-conflict feedback.

### UX-25. Two buying-stage systems are not connected

**P2 | L+C | High confidence**

- **Observed/source:** Customer Journey uses nine stages such as Internal alignment and Business case. Signals/Evidence use an eight-stage lifecycle with different identifiers and meanings. The journey remains a prototype persona mapping; corrections/classification do not visibly connect the two.
- **Sources:** [persona JOURNEY_STAGES](../lib/personas/types.ts#L37), [Signals filters](../app/(rail)/exploration/page.tsx#L213), [PersonaLayer](../components/persona-layer.tsx#L15).
- **Fix / acceptance:** define an explicit mapping or clearly distinguish "buyer committee journey" from "content targeting stage". Provide a crosswalk and linked filtering, or clearly say no mapping exists. Do not silently force a one-to-one mapping where the concepts differ.

### UX-26. Persona review totals mix different kinds of work

**P2 | L+C | High confidence**

- **Observed:** Dataset showed 1 Proposed update, while cards showed 5 to review for Accounting and 3 each for two hypotheses. Accounting detail showed 1 proposed update plus validation-needed blocks.
- **Cause:** summary counts pending proposals; card counts add unusable/validation-needed blocks. Both use review language without distinguishing the units.
- **Sources:** [persona card totals](../components/persona-library.tsx#L33), [persona review/coverage](../components/persona-detail.tsx#L43), [Dataset PersonasTab](../app/(rail)/dataset/page.tsx).
- **Fix / acceptance:** show "1 pending decision" separately from "4 claims needing validation". Every count must link to the matching filtered queue and reconcile across library, card and detail.

### UX-27. Email settings read errors appear as a new-user state

**P2 | C | High confidence; failure path**

- **Cause:** `loadIntake` destructures Supabase `data` but ignores query errors, defaulting handle to null, addresses to empty and guide state to false.
- **Consequence:** an existing account can appear unconfigured and invite duplicate setup when its records are temporarily unavailable.
- **Sources:** [loadIntake](../app/(rail)/settings/page.tsx#L110), [setup branches](../components/rail/email-intake-settings.tsx#L56).
- **Fix / acceptance:** render explicit partial/unavailable states with retry; do not render successful empty-state creation controls for failed reads. Test each query failing independently.

### UX-28. A failed guide send can permanently disable retry

**P2 | C | High confidence; failure path**

- **Cause:** the one-time lifecycle claim is stored before Postmark delivery; failed delivery does not release it. A later request can return already sent, and the client sets `sent=true` regardless of the response's `sent` field.
- **Also:** the claim is per-user, while the UI promises delivery to every verified address, including addresses added later.
- **Sources:** [claim/send lifecycle](../lib/email-intake/lifecycle-emails.ts#L9), [manual guide](../lib/email-intake/lifecycle-emails.ts#L55), [GuideEmailButton](../components/email-intake-settings-actions.tsx#L243).
- **Fix / acceptance:** distinguish requested, sending, delivered and failed; track recipients and allow safe retry. Simulate rejection then success; only successful delivery should produce the delivered state.

### UX-29. Quota controls disappear on failure

**P2 | C | High confidence; failure path**

- **Cause:** quota loading returns null on error; the form omits the quota section rather than displaying an unavailable state. Dashboards handles the same class of failure explicitly.
- **Sources:** [loadBudgets](../app/(rail)/settings/page.tsx#L48), [SettingsForm](../components/settings-form.tsx#L27), [dashboard comparison](../app/(rail)/dashboards/page.tsx#L123).
- **Fix / acceptance:** keep the section present with a clear failure and retry action. A failed read must not look like the feature was removed or no quota exists.

### UX-30. Failed map saves leave a success-looking position

**P2 | C | High confidence; failure path**

- **Cause:** placing/removing updates local `placed` before the request. On error, it sets an error message but does not roll the map back or mark the position unsaved.
- **Sources:** [PositioningMap save/remove](../components/rail/context-panels.tsx#L66).
- **Fix / acceptance:** restore the last persisted position or visibly mark an unsaved draft with Retry/Discard. With a failed request, the screen and a reload must not contradict each other without explanation. Also test repeated keyboard nudges and out-of-order responses.

### UX-31. Initial positioning requires a pointer

**P2 | C | High confidence**

- **Cause:** unplaced-company buttons select a company, but placement is handled by pointer coordinates on a nonfocusable map. Arrow-key movement exists only after a placement already exists; dashed suggestions also lack an equivalent keyboard adjustment.
- **Source:** [PositioningMap](../components/rail/context-panels.tsx#L39).
- **Fix / acceptance:** offer accessible numeric coordinates or a keyboard placement mode, with axis meanings and confirmation. A keyboard-only user must place, adjust, accept/reject and remove without a pointer.

### UX-32. The Source pane can contradict retained-file status

**P2 | C | High confidence**

- **Cause:** FileTile knows about retained assets and can offer Open/Download, but the Source pane tests HTML/original URL and otherwise says the original file is not stored. The pre-add confirmation also does not use a retained binary asset for this distinction.
- **Sources:** [FileTile](../components/rail/files-workbench.tsx#L29), [confirmation source message](../components/rail/files-workbench.tsx#L260), [preview Source branch](../components/rail/files-workbench.tsx#L807).
- **Fix / acceptance:** distinguish retained original asset, original remote page, sanitized email HTML and unavailable original. Test PDF/PPTX with an asset but without HTML/URL; the UI must not claim the original is absent.

### UX-33. Daily spend data is inaccessible without hover

**P2 | C | High confidence**

- **Cause:** daily amounts exist in `title` on nonfocusable chart divs; visible axis text contains dates only. No data table/text series accompanies the chart.
- **Sources:** [ColumnChart](../components/rail/charts.tsx#L27), [SpendView](../app/(rail)/dashboards/page.tsx#L63).
- **Fix / acceptance:** provide a table with every date and formatted amount, plus meaningful chart semantics. Keyboard and screen-reader users must retrieve the same values as pointer users.

### UX-34. Activity failures look like no active work

**P2 | C | High confidence; failure path**

- **Cause:** polling initializes `next=[]`; non-OK responses and exceptions replace active operations with empty state, causing the pill to disappear.
- **Consequence:** a network problem can appear to mean a task finished, especially while users navigate between screens.
- **Source:** [ActivityIndicator polling](../components/rail/activity-indicator.tsx#L15).
- **Fix / acceptance:** retain the last known state, mark it stale and expose retry/details. Simulate a failed poll during a running task and during an awaiting-review task; neither should silently vanish.

### UX-35. Campaign hooks have no route back to their support

**P3 | C | High confidence**

- **Cause:** hooks retain `insightId` but render as nonlinked cards; the heading promises evidence-backed campaign ideas.
- **Sources:** [deriveCampaignHooks](../lib/context-manual.ts#L62), [HooksCard](../app/(rail)/context/page.tsx#L256).
- **Fix / acceptance:** add "Inspect supporting insight/evidence" and clarify that these are repackaged recommended actions, not separately researched campaign recommendations.

### UX-36. File naming differs between Files and Exploration

**P3 | L+C | High confidence**

- **Observed/source:** Files uses metadata filename; Statements uses the evidence title. In confirmation, editing File name does not update the separate `draft.title` submitted as evidence title. The live account showed different names for corresponding email material.
- **Sources:** [filename field](../components/rail/files-workbench.tsx#L218), [confirm payload](../components/rail/files-workbench.tsx#L572), [Files mapping](../lib/competitive-intelligence/repository.ts#L850).
- **Fix / acceptance:** distinguish original filename from user-facing document title, keep originals immutable, and use a consistent display title in Files, Statements, Evidence and citations. Rename once and verify every linked surface.

### UX-37. Dashboard labels and period descriptions are misleading

**P3 | L+C | High confidence**

- **Observed:** spend groups included UUID-heavy `Ci Dossier ...` labels. Operations showed August records while the page description named a recent 30-day period.
- **Cause:** Operations and Policy review are not passed the selected period, while the common description presents it. Workflow display-name fallback leaks IDs.
- **Sources:** [dashboard header/loaders](../app/(rail)/dashboards/page.tsx#L36), [OperationsView](../app/(rail)/dashboards/page.tsx#L142), [cost overview formatting](../lib/cost-lab-data.ts).
- **Fix / acceptance:** label Operations as latest N/all-time or actually filter it; identify runs by company, action and timestamp, with IDs in details. A user must tell why two rows differ without decoding a UUID.

### UX-38. Tab and radio semantics are incomplete

**P3 | C | High confidence**

- **Cause:** shared client Tabs have tab roles but no roving tabindex, arrow-key navigation or panel association. SegmentedControl and scope modes similarly use radio semantics without radio-group keyboard behavior; scope modes are inside a generic group.
- **Sources:** [Tabs/SegmentedControl](../components/rail/interactive.tsx#L41), [ScopeControl](../components/rail/rail-shell.tsx#L41).
- **Fix / acceptance:** either implement the ARIA interaction pattern fully or use ordinary buttons/links with appropriate state. Test arrow keys, Home/End where applicable, focus order and announced active panel.

### UX-39. Successful resend verification has no confirmation

**P3 | C | High confidence**

- **Cause:** success only refreshes the row, which remains Pending verification; the response is ignored and no success status is announced.
- **Source:** [VerifiedAddressRowActions](../components/email-intake-settings-actions.tsx#L207).
- **Fix / acceptance:** show and announce "Verification sent", destination and next-step guidance; explain any cooldown. Test successful resend independently of eventual verification.

### UX-40. Names and empty states do not teach the intelligence workflow

**P3 | L+C | High confidence**

- **Observed:** the app combines Market dossier, PMM OS, Dataset, Exploration, Context, Thinking points, Statements, Signals, knowledge, briefs, briefings and dossiers. Accepted signals existed while Thinking points remained empty; company detail says Analyze captured evidence without linking directly to the relevant eligible evidence/action. Persona lens also names both a priority-sorting control and a separate knowledge-reading page.
- **Sources:** [shell identity](../components/rail/rail-shell.tsx#L139), [ThinkingPoints](../app/(rail)/context/page.tsx#L173), [company empty intelligence](../app/(rail)/competitive-intelligence/companies/[companyId]/page.tsx#L344), [PersonaSelect](../components/rail/persona-select.tsx#L9), [PersonaLayer](../components/persona-layer.tsx#L9).
- **Fix / end state:** teach "Material -> Statements/facts -> reviewed Signals and event candidates -> Context". Dataset manages inputs, Exploration reads and questions them, Context presents reviewed understanding and events. Regulators is an input-management tab, not a separate analytical destination. Keep Statements (source claims), Signals (reviewed synthesis), event candidates (unaccepted dated proposals), accepted events and interpretations distinct.
- **Acceptance:** empty states identify the missing input and link to a task that supplies it. Do not imply that accepting a Signal automatically creates an Insight or event. A new PMM can explain where material goes, ask a cited question, review a dated candidate from chat and find it on Context Timeline without developer guidance or a market-dossier export.

### WF-01. Move regulatory management into Dataset; distribute its knowledge

**Requested workflow | Not an additional observed defect | Implements the Regulators decision**

- **Entry/end state:** Dataset contains Files, Companies, Sources, Personas and Regulators. Regulators retains add/edit/archive, source configuration, upload/capture, cadence/next-run visibility, jurisdiction and update triage. The rail has no Regulators item. Redirect `/regulators` and its filtered/deep-linked forms to `Dataset -> Regulators`, preserving the selected update and supported filters.
- **Knowledge handoff:** captured regulator material remains evidence with its existing identity/provenance. Its extracted Statements/facts appear in Exploration's Statements/Evidence; accepted Signals appear in Signals. Dated regulatory passages can produce proposed events; only reviewed accepted events appear by default on Context Timeline. A triage status such as "assessed" is not event acceptance.
- **Source grounding:** [existing regulator management](../app/(rail)/dataset/regulators-tab.tsx), [Dataset composition](../app/(rail)/dataset/page.tsx), [market-event classification](../lib/competitive-intelligence/events.ts), [Timeline layers](../lib/competitive-intelligence/timeline.ts). Reuse the current governance/evidence relationships; an agent must trace missing downstream coverage before adding storage.
- **Function filled:** users configure and maintain a regulatory source once, then encounter its facts and dates where they already explore and interpret other material. Preserve impact/compliance triage as human judgement; extraction must not silently assign it.
- **Acceptance:** one captured regulatory update is reachable from Dataset -> Regulators, its evidence and extracted Statements in Exploration, and an accepted cited event in Context. Each links back to the same origin. Regulator edits/history/cadence survive migration; no duplicated evidence or event is created merely by moving views. Company subsets and the separate regulatory-context control follow UX-09.

### WF-02. Make preparation, search and reading explicit AI-assisted tasks

**Requested workflow | Not an additional observed defect | Extends UX-03/UX-06/UX-16**

| Stage | User action and AI role | Visible result and next action |
| --- | --- | --- |
| Prepare | Review stored material manually; optionally request title suggestions, cleanup or gap identification | Inspectable proposed changes, original retained, accept/edit/discard |
| Fill a gap | Chat says which information is absent; user explicitly chooses search with a visible question/entity scope | Retrieved sources/URLs and dates; select and capture relevant material for review, not an uncited addition to the answer |
| Read and understand | Ask about selected text/sources; request Statements or dated entries | Cited answer, actual input coverage, proposed Statements and Timeline candidates |
| Review and use | Accept/edit/reject proposals from chat or the linked review queue | Saved Statements via the existing extraction/review contract, accepted events on Context Timeline, consistent counts and source links |

- **Boundaries:** browsing/ordinary chat never silently starts paid search or cleanup. Disclose what material is sent, use existing provider approval/budget handling, and distinguish stored evidence from uncaptured search results. Search results cannot support a saved accepted claim/event until captured and accessible under the same ownership rules as its destination.
- **End state:** AI reduces base-level preparation work and helps interpret text, but users can complete manual work without it. Saved source-derived Statements preserve exact excerpts; AI paraphrases are interpretations, not fabricated verbatim Statements.
- **Acceptance:** exercise manual-only preparation, accepted/rejected cleanup, insufficient evidence -> explicit search -> captured source -> cited answer, and provider/search failure with retry. Never turn an error into empty successful output or silently mutate knowledge. No new AI vendor or observability platform is required by this plan.

### WF-03. Suggest and create Context Timeline events from chat

**Requested workflow | Not an additional observed defect | New capability, reusing existing events**

- **Trigger:** when text read for an answer contains an identifiable dated occurrence, deadline, consultation window, publication, effective date, release or other time-bound entry, chat renders "Timeline candidates" alongside its cited answer. Also provide explicit "Find timeline candidates" for selected text/sources. No dated content is a valid result, not a reason to invent an event.
- **Candidate card:** show description, company/regulator, event type, event date and supported precision, supporting excerpt/source, and rationale or ambiguity. Distinguish a regulation's publication from its effective date; do not substitute retrieval time for occurrence time. Future deadlines are labelled future. Month-only evidence stays month precision; unresolved year/date is labelled "Needs date" and cannot be accepted until resolved.
- **Actions:** "Add to Timeline" opens inline review of that candidate; "Edit", "Reject" and "Open source" are available. Confirmation saves an accepted event and returns a persistent link to `Context -> Timeline` with that event selected and in view. A separate "Save for review" stores a proposed candidate and links to the review queue; it does not count as an accepted Timeline event.
- **Persistence contract:** use [event-service](../lib/competitive-intelligence/event-service.ts), [event schema/citations](../lib/competitive-intelligence/events.ts), [candidate review endpoint](../app/api/v1/competitive-intelligence/companies/[companyId]/event-candidates/[setId]/review/route.ts) and [Timeline](../lib/competitive-intelligence/timeline.ts). Extend the existing candidate/extraction path for chat provenance rather than calling the manual-event API to bypass AI review. The current [chat response](../lib/competitive-intelligence/evidence-chat.ts) contains only answer/citations, so structured proposals and validated save/review plumbing are required, not just a prompt or client-side card.
- **Integrity:** server checks citations against the actual authorized text read, event date/precision/type and target identity. Preserve evidence excerpt/span, chat/task provenance and review history. Reuse existing candidate-set/decision conventions; add an idempotency/duplicate guard for repeated clicks, retries and regenerated proposals. A possible existing match is linked for review, not blindly merged or inserted again.
- **Dates/windows:** the current event model supports day/month points, not general intervals. Represent a well-supported window by explicitly labelled start/end candidates using existing event types, each with its own source-supported date; retain their relationship in context. Never guess an end date or introduce a parallel calendar model. Missing/relative dates stay unresolved unless the source supplies a reliable anchor.
- **Acceptance:** from one cited passage, accept an event without leaving chat; reload Context and find the same persisted event and citation. Rejecting never creates an accepted event; editing retains provenance. Test month precision, ambiguous dates, a future deadline, publication/effective dates, a two-boundary window, duplicate/retry, out-of-scope citation, unavailable source, failed save and filtered/out-of-window navigation. The saved-event link must reveal the event or explain the filter change, never lead to an apparently empty Timeline.

### Target-flow walkthrough: one regulatory publication

This is a hypothetical acceptance fixture, not a claim about a live regulation.

1. In Dataset -> Regulators, capture a publication that explicitly says it was published on 12 October 2026 and takes effect on 1 April 2027. The original and readable text appear in Files/Evidence with the same regulator identity.
2. Inspect extracted Statements in Exploration. Ask "What changed, and when?" Chat gives a cited answer and two separate candidates: Regulation published, 12 October 2026; Regulation effective, 1 April 2027. Neither publication time nor retrieval time stands in for the effective date.
3. Edit the effective-date description and confirm Add to Timeline. Save the publication candidate for later review. The result is one accepted event and one proposed candidate, not two accepted events or a duplicate source.
4. Open the saved-event link. Context -> Timeline reveals the future effective-date event in market context, with its supporting excerpt and link back to the captured publication. A selected competitor subset is still visible as that subset; the UI does not claim the regulation applies to every selected company.
5. Ask a follow-up not answered by the publication. Chat identifies the gap and offers an explicit search. Only after approval, capture and review can a new source support a saved claim or event.

**Function filled:** regulatory collection, text understanding and decision timing form one traceable journey. The user does not need a separate Regulators menu, an aggregate export or manual re-entry of a date already found in the text.

## Cross-cutting design recommendations

These are D recommendations, not additional confirmed defects.

### D1. Organize the app around goals, not only containers

Keep existing routes where practical, but give the navigation explanatory subtitles or clearer task names:

| Current container | Suggested user-facing framing | Primary action |
| --- | --- | --- |
| Dataset | Collect: Files, Companies, Sources, Personas, Regulators | Add material / review received material / manage regulatory sources |
| Exploration | Explore: Evidence, Statements, Reviewed signals | Ask a cited question |
| Context | Understand: Comparison, Timeline, Positioning, company outputs | Review a finding / use accepted knowledge |
| Dashboards | Usage & operations | Inspect spend / resolve work |
| Settings | Workspace settings | Configure capture, budgets and models |

Dataset, Exploration and Context remain the primary labels for this change; explanatory copy is preferable to another route-renaming exercise. Moving Regulators and removing market-dossier export are approved decisions, not optional naming experiments.

### D2. Make provenance progressive, not dominant

Show outcome, freshness, missing prerequisites and next action first. Put policy versions, task IDs, hashes and scan traces under Technical details. Preserve the excellent provenance rather than removing it.

### D3. Add one connected readiness/review model

For every company/output, show:

1. Material captured.
2. Review waiting.
3. Accepted knowledge/signals/events.
4. What can be generated now.
5. What is missing, with a link that resolves that exact gap.

Do not merge distinct entities just to reduce labels. Connect them visibly and count their work separately.

### D4. Clarify "monitor" versus scheduled collection

The Sources footnote correctly explains that capture is on demand, apart from configured regulator background scans. "Monitor" and "monitored source" still imply automatic checking elsewhere. Show the actual cadence/off state alongside each source and in onboarding; distinguish capture once, enabled for manual capture, and scheduled collection.

### D5. Make the persona lens's limits explicit

In Context it reweights Thinking points; in Statements it sorts term matches; in the separate Persona lens page it reads shared knowledge. It is not the same as filtering accepted Signals by a typed persona relation. Explain these effects at the control rather than suggesting one universal lens.

### D6. Make empty outcomes useful rather than punitive

An honest "no insights", "insufficient evidence" or "no accepted events" is a good outcome when evidence is insufficient. Pair it with the smallest next action and explain what will change. Avoid making setup completion or overall success depend on generating more objects for their own sake.

## Capture boundary decision

**R1. Does imported email keep the privacy scope promised in Email capture?**

The settings copy promises account-private email. The import path starts from an identity-scoped Supabase repository but then creates company evidence through the D1 Competitive Intelligence service; the import screen does not explain that transition.

Sources: [privacy copy](../components/rail/email-intake-settings.tsx#L106), [import boundary](../lib/dataset-files-import.ts#L39), [capture service](../lib/competitive-intelligence/service.ts).

This audit did not test a second account or establish an access-control vulnerability. Before broader use, verify the intended ownership/audience of imported evidence, statements, exports, and AI requests. Explain any change of audience and require an explicit action if it changes. Keep this distinct from the confirmed manual-review/AI-disclosure issue UX-06.

**Resolved for A05 by the owner:** explicit import may copy reviewed email text/metadata into the **app dataset audience**. Capture/raw MIME remains account-private. Every captured email, including confidently matched material, now requires review and a sharing checkbox before Add to dataset. The server verifies access to the private email and requires explicit consent; company matching does not establish permission. Inventory links to existing imports, including archived evidence, do not expand the raw source's audience or restore it. This is an intentional disclosed audience transition, not a claim that D1 evidence remains account-private.

## Agent-ready change list

This is an implementation backlog, not a statement that changes have shipped. Each item is a bounded work package; inspect the sources linked in its findings before editing. Dependencies are actual integration prerequisites, not a request to implement everything serially. All 40 original findings are assigned below; WF requirements are additional requested behavior.

### Implementation progress

**2026-10-26: A01-A14 implemented locally on `audit/ui-ux-app-flows`; production deployment not verified. D1 migrations 0035 (A09), 0036 (A10) and Supabase migration 20261026210000 (A12) are prerequisites. The user reported successful A12 SQL execution; its remote target/application was not independently verified. A11, A13 and A14 add no migration.** See the [complete change summary and documentation inventory](ui-ux-implementation-summary-2026-10-26.md). The [Notion-ready update](notion-ui-ux-update-2026-10-26.md) is prepared for the user's manual publication, not published.

#### A01 validation and behavior

- Removed the Competitors-only control; All changes to Reset to all for a subset. Last-company removal resets to All. Old `scope=others` URLs become explicit active non-Self competitor IDs with an explanation; zero matches stay an explicit empty selection (`scope=none`), not All.
- Company identities now preserve Self/category/archive status across scope consumers. Selected archived companies remain visible in the filter. A failed filter read is shown as unavailable and never rewrites a saved selection to an empty one.
- Default Statements source selection tracks eligible sources on client scope transitions. Deliberate subsets remain visibly labelled with Use all sources. Clear filters also resets sentiment.
- Added validated local working-context links for primary company/evidence/insight entry points, related details, company tabs and return navigation. Statement source links carry the current local search/theme/sentiment/source selection so those filters return with the user. Company All insights now opens scoped Context; legacy company-insight URLs map to scope.
- Company controls are hidden on shared Personas, standalone Regulators, Settings and workspace operations. Context explicitly labels manually added notes as workspace-wide. Regulatory market-context inclusion/hiding is still A08, not shipped by A01.

Validation:

```sh
node --import tsx --test tests/scope.test.ts tests/working-context.test.ts tests/context-dossier.test.ts tests/context-timeline.test.ts tests/company-dossier.test.ts tests/dataset-files.test.ts
# Passed: 64/64.
node --import tsx --test --test-name-pattern='governance insight UI' tests/competitive-intelligence.test.ts
# Passed: 1/1.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Blocked: six errors in untouched tests/production-smoke.test.ts and tests/signals-stage.test.ts.
```

Targeted ESLint passed for all 21 changed/new code and test files. Local-browser checks passed for subset -> Reset to all restoring default sources, last selection -> All, deliberate source exclusions surviving a reset, clearing sentiment, filtered Statements -> evidence -> return, company list -> Sources tab -> return with archive/scope intact, legacy company-insights redirect, legacy scope migration, explicit empty scope and shared Personas without a company control. The local fixture has two companies and one statement source; larger retrieval/AI-coverage thresholds are A02 and are not validated by these browser results. No production actions or provider requests were performed.

#### A02 validation and behavior

- Added scoped, counted repository pages for Files, statement-source documents, Evidence and Insights. Company restrictions and discovery exclusions now run before limits. Empty company/evidence-ID selections return no records rather than falling through to unrestricted reads. Stable ordering includes an ID tiebreaker.
- Added visible included/total ranges and previous/next links for active/archived Files, statement-source documents, Evidence and Context Insights. Scope reset returns to the first page. File-local filtering/bulk actions, Statements filtering/chat and persona-ranked insights explicitly describe their page boundary.
- Files attention counts now query the full matching scope, not just loaded rows. Context Insights and evidence-derived data are scoped in SQL and retain their page metadata. The still-existing export temporarily discloses its included/total counts; A04 will remove it rather than expand or repair it.
- Chat now previews the first 120 eligible statements in its declared current display order, showing eligible/included counts, source count and partial/omitted companies before sending. It does not promise exhaustive answers for larger pools; narrowing filters can bring a previously excluded statement into the selected input.
- The chat endpoint reconstructs every submitted statement from stored active, non-archived, non-discovery evidence, enforces the supplied company scope, rejects stale/dismissed/out-of-scope selections and rejects requests over 120 without calling AI. It explicitly loads up to 120 evidence sources, avoiding the former hidden 60-source repository default. The answering service also refuses oversize inputs instead of silently slicing.
- Answer coverage and cited source links are saved with that question and remain stable when the visible filters change. Unresolved answers label the selected input without falsely claiming the model read it. Statement-source text/sentence derivation limits are disclosed separately from the AI limit.

Validation:

```sh
node --import tsx --test tests/retrieval-coverage.test.ts tests/statements-chat.test.ts tests/working-context.test.ts tests/scope.test.ts tests/archive.test.ts tests/dataset-files-review.test.ts tests/context-dossier.test.ts
# Passed: 58/58, including nested D1 integration cases.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Same six baseline errors in untouched tests/production-smoke.test.ts and tests/signals-stage.test.ts; no additional diagnostics.
```

Targeted ESLint passed for all 15 changed/new code and test files. The new [retrieval/coverage tests](../tests/retrieval-coverage.test.ts) seed 130 older target-company records, 130 newer competing-company records, 210 discovery-only records and regulatory/inactive-company fixtures. They verify the 60/100/200 retrieval boundaries, count/filter consistency, archive/attention states, empty selections, page continuity and 120 separately sourced chat statements. The 121st-statement fixture explicitly verifies omitted-company disclosure, service rejection of oversize inputs and inclusion after narrowing. Rendered-UI tests check preflight coverage and page ranges/links.

Local-browser checks verified document/result totals across Statements, Evidence, Files and Context, recovery from an out-of-range page, preflight coverage, and a mocked chat response retaining its original coverage and citation after a company-filter change. The browser response was intercepted locally; no provider was called. No production writes, schema migrations or dependency changes were needed. The temporary local preview was stopped after validation.

#### A03 validation and behavior

- Dataset now includes Regulators alongside Files, Companies, Sources and Personas. The existing workspace is composed into the tab; add/edit/archive/restore, upload/capture entry points, source management, review controls, update detail, archive history and scan scheduling use the same records and APIs. Regulators explicitly covers all regulatory bodies independently of the company comparison.
- Regulator links target `/dataset?tab=regulators`. The legacy `/regulators` GET handler issues a 307 preserving regulator, status, impact, compliance, jurisdiction, archive visibility, selected update and company scope. It reads the request URL directly: local end-to-end validation caught the vinext page-redirect path receiving empty search parameters, so the redirect is a route handler rather than a page component. No schedules are reset and no data migration is required.
- Missing regulator settings/source/date reads are logged and disclosed. Settings cannot be edited from fabricated cadence-off defaults after a failed read. Hidden/missing selected updates show an explicit recovery link rather than silently clearing the detail area.
- Removed the standalone rail destination. Mobile navigation is one row: Dataset, Exploration, Context and More. More provides Dashboards, Settings and theme switching; it supports keyboard activation, Escape dismissal and focus return. The fixed row and main content reserve the same safe-area space.
- Dataset section links scroll horizontally on narrow screens and remain ordinary keyboard-operable links with current-page state. Preview selectors use native pressed buttons instead of an incomplete ARIA tab pattern; the cadence radio group has roving focus, arrow wrapping and Home/End. Modal Escape/native-cancel handling preserves guarded review behavior.

Validation:

```sh
npx tsx --test tests/regulators-view.test.ts tests/regulators-navigation.test.ts tests/dataset-view.test.ts tests/regulator-schedule.test.ts tests/regulator-recovery.test.ts tests/scope.test.ts tests/working-context.test.ts tests/production-smoke.test.ts tests/archive.test.ts
# Passed: 57/57.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Same six pre-existing implicit-any diagnostics in tests/production-smoke.test.ts and tests/signals-stage.test.ts; no new diagnostics.
```

Targeted ESLint passed for changed implementation/test files. The new [navigation/workspace tests](../tests/regulators-navigation.test.ts) render a selected regulatory update, inspect unchanged cadence/version/count/source data, verify read-only loading and unavailable-settings behavior, and test the redirect and rail contracts. Existing schedule tests verify archive/restore retains stored settings. Production smoke expectations now include the canonical tab and the legacy redirect; production smoke itself was not run.

Local browser checks at 320/390/768px found no horizontal body overflow on the Regulators tab and no obscured final content. The mobile bar measured 65px rather than the audited stacked ~207px. Keyboard Tab traversed all five Dataset links and scrolled Regulators into view at 320px. More -> Settings retained company scope and browser Back restored the full filtered tab URL. More Escape returned focus to its trigger; cadence arrows, wrap, Home and End changed focus/selection correctly, then Cancel discarded the draft without a save. HTTP/browser checks verified every supported old-link query survived the redirect; a selected-update fixture verifies the actual update detail. No production writes, live AI requests, migrations or dependency changes were needed. Regulatory facts/accepted events across Exploration/Context remain A08, not part of this move.

#### A04 validation and behavior

- Removed the aggregate **Export market dossier** header action, dialog, section selection, API route and feature-only Markdown serializer. The retired `/api/v1/competitive-intelligence/dossier` URL now returns 404; no replacement export or redirect was added.
- Caller inspection found the evidence-page query, evidence-derived export Timeline, scope label and evidence-offset argument in the Context overview loader were export-only. Removed those reads/fields while retaining scoped insight pagination, the matrix, hooks, company dossier/briefing lists and the separate reviewed-event Timeline loader.
- Retained company dossier composition/storage, source registers, stakeholder briefings and both individual Markdown download routes unchanged. Replaced export-only tests with absence/retained-download regressions; the company test downloads the exact Markdown from a real composed/stored dossier.

Validation:

```sh
npx tsx --test tests/context-dossier.test.ts tests/company-dossier.test.ts tests/context-timeline.test.ts tests/regulators-navigation.test.ts tests/retrieval-coverage.test.ts
# Passed: 58/58, including nested D1 retrieval cases.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Same six pre-existing implicit-any diagnostics in tests/production-smoke.test.ts and tests/signals-stage.test.ts; no new diagnostics.
```

Targeted ESLint and `git diff --check` passed. Absence tests inspect application callers and the removed feature files; shell rendering includes no export entry point. The retrieval regression now rejects attempts to load export-only evidence from the Context overview, while preserving SQL-scoped insight paging. Timeline regressions still cover reviewed events, optional evidence chronology, regulatory market lanes, review and correction behavior.

Local browser checks at 1280/390/320px found no export action/link in the header or mobile More dialog. Context Dossiers still exposes Company dossiers and Stakeholder briefings; Context Timeline still renders its reviewed-event controls and separate optional evidence-date layer. HTTP checks returned 404 for the retired aggregate API and 200 with Markdown attachment headers for an existing local stakeholder brief. The local fixture has no composed company dossier; the D1 integration test verifies its retained download instead. No production writes, provider calls, schema migrations or dependency changes were needed. The temporary preview was stopped after validation.

#### A05 validation and behavior

- Capture Settings links to the account-private Files inventory. Its counts explicitly cover the 100 newest received emails across company filters, distinguishing pending import, capture review/error, imported and dismissed. Failed reads expose retry rather than an empty-inbox success.
- Resolved R1 as described above. All imports are prepared without storage, then explicitly reviewed and shared. Server-side private-email ownership checks cover review, confirmation and dismissal. Quarantine is refused. Repeated imports detect evidence independently of a new company guess and include archived evidence, without restoring it.
- Manual review makes no provider request. Optional title preparation uses the existing confidential/economy router and unchanged prompt, discloses up to 1,200 input characters and a $0.01 task ceiling, displays current/proposed titles and requires Apply or Reject. Provider failures, incomplete output and invalid keys are explicit errors, not fallback-title successes. The bounded AI capability here is title assistance; conversion/manual text editing handle other preparation, not a new full-text cleanup platform.
- Files uses the evidence title, while the original filename and assets remain separate. Preparation states distinguish stored source, readable text, review, running, unresolved and failed work. Scanned/source-only PDFs and empty decks do not appear text-ready. Evidence/processing detail links expose later intelligence work; preparation does not claim to create insights or accepted events.
- Retained binary assets default to Source with Open/Download. Sanitized email HTML is labelled as a preview, not raw MIME; private captured raw email is not represented as lost or copied into the dataset. Upload original-storage failures now surface.

Validation:

```sh
npx tsx --test tests/dataset-files-import.test.ts tests/dataset-files-review.test.ts tests/dataset-files.test.ts tests/dataset-files-convert.test.ts tests/retrieval-coverage.test.ts tests/archive.test.ts
# Passed: 59/59, including D1 integration and API validation cases.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Same six baseline diagnostics in untouched tests/production-smoke.test.ts and tests/signals-stage.test.ts; no new diagnostics.
```

Targeted ESLint and `git diff --check` passed. Local browser tests used intercepted capture/AI responses, not production mutations or live providers: matched/unmatched/duplicate/failed/already-present preparation, zero title requests for manual review/add, consent blocking, title failure/rejection/application, unchanged text/filename, imported-evidence handoff, repeated import reporting zero new files, explicit inventory failure/retry and retained-binary Source/Open/Download. The new inventory card fits 1280/390/320px without internal overflow; the broader existing mobile Files-table issue remains A13. No production data, schema, dependency or prompt changes were made.

#### A06 validation and behavior

- Added explicit reading tasks for a question, summary, supported comparison and supporting-Statement selection. A user can select exact excerpts; the existing coverage preflight, 120-statement bound, server scope/dismissal validation, confidential-provider approval, quota and $0.05 reading ceiling remain intact. Failed reading exposes a current-selection retry without searching.
- The answer's missing-information explanation has an explicit public-search action; a direct gap-search action works without a preceding model request. The public query is editable and must be approved alongside the active in-scope company before provider charges. Stored evidence and chat history are never added to the search request. Private details must be removed from any suggested query.
- Reused the existing Tavily/OpenAI search wrappers and usage telemetry, with a distinct gap-search workflow. Tavily gets one requested topic; OpenAI remains bounded to six web-search tool calls. This search path, unlike routed reading, has no per-task dollar cap; the UI discloses that before approval rather than claiming the reading cap covers it.
- Results remain uncaptured URLs, with search time and unknown publication dates labelled separately. Search-provider synthesis is not stored or passed to chat. Review collects a selected public page with existing URL/robots/redirect/type/size guards and paid rendering explicitly disabled; text/title are inspectable before explicit dataset confirmation. Discard and collection failure write no evidence.
- Confirmed capture uses immutable evidence storage and derives exact Statements through the existing contract. The stored source is loaded into the reading selection beyond the original source page if necessary, and remains scope-filtered. Subsequent answers cite those stored excerpts. Supporting-Statement proposals display exact source text with source/use/reject actions; using one selects it for reading rather than saving a model paraphrase. No accepted claim/event or automatic follow-up AI request is created.

Validation:

```sh
npx tsx --test tests/evidence-reading.test.ts tests/statements-chat.test.ts tests/retrieval-coverage.test.ts tests/cost-lab-telemetry.test.ts tests/dataset-files-import.test.ts
# Passed: 44/44, including persistent D1 search -> reviewed capture -> stored Statements -> cited reading.
npx tsx --test --test-name-pattern='public URL validation|source acquisition validates|source acquisition rejects|source acquisition enforces|robots policy' tests/competitive-intelligence.test.ts
# Passed: 6/6 reused public-collector guard cases.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Same six baseline diagnostics in untouched tests/production-smoke.test.ts and tests/signals-stage.test.ts; no new diagnostics.
```

Targeted ESLint and `git diff --check` passed. Local browser checks used intercepted providers: ordinary question -> missing evidence -> approved search -> uncaptured URL -> discard with zero captures -> review/confirm -> exact stored-excerpt selection -> cited reading; supporting-Statement use/reject; provider failure/retry, empty search, collection failure, query edits resetting approval, reading-provider failure/retry with zero searches, scope-restricted company options and 1280/390/320px search-result layouts. Model/prompt output quality has not been tested against live providers; these are contract, persistence and UX checks. No production writes, paid provider calls, dependency additions or migrations were made.

#### A07 validation and behavior

- Added **Find timeline candidates** for selected excerpts and optional suggestions alongside reading answers. The extra task is off by default so ordinary reading keeps its existing consent/cost boundary. Opting in discloses confidential standard-tier routing, the selected organisation count and the combined ceiling ($0.08 per organisation). Suggestions beside an answer use the original reading input/scope snapshot.
- Shared the chat endpoint's server reconstruction of stored Statements, scope/dismissal checks and 120-excerpt bound. Chat extraction uses exact per-Statement spans (not concatenated or unselected document text), with no profile-scan six-document cutoff. Publication metadata is excluded as a date anchor; retrieval dates are never supplied. Prompts distinguish publication/effectiveness and labelled window boundaries; deterministic date/span/type validation still governs persistence.
- Reused proposed-event storage, durable extraction operations, existing company review queue, evidence-product/feedback recording and immutable corrections. Cards include source/rationale, date precision and future status. Inline review supports description/type/date edits, confirmation, rejection/reason and cancel/keep-for-review. Needs-date source excerpts cannot be accepted; capture/select a source resolving their date/year before proposing again.
- Added partial-set reviews while retaining whole-set callers. Validate every decision before writing; an edited proposal's acceptance/correction is atomic. Duplicate proposal inserts are guarded inside D1 batches, repeat reviews return explicit conflicts, and matching events link to inspection. Only reviewed accepted events count for the default Timeline. Unresolved-organisation retries leave successful proposals intact.
- Accepted-event links include the organisation and event ID. Context opens the detail and scrolls the canvas to the date, including outside the current time window; conflicting type/review filters widen with an explanation. Unavailable scope/state is reported explicitly.

Validation:

```sh
npx tsx --test tests/context-timeline.test.ts tests/retrieval-coverage.test.ts tests/evidence-reading.test.ts tests/statements-chat.test.ts
# Passed: 46/46, including D1 chat proposal -> partial review/edit/reject -> persisted Timeline,
# month/day/date grounding, publication/effectiveness, window boundaries, duplicate/race guards,
# failed-edit rollback, approval/scope/dismissal/archive checks and filtered deep-link loading.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Same six baseline diagnostics in untouched tests/production-smoke.test.ts and tests/signals-stage.test.ts; no new diagnostics.
```

Targeted ESLint and `git diff --check` passed. Local browser checks used intercepted AI extraction/answers with real local review writes: suggestions alongside a cited answer, explicit find/approval, source/date/future/Needs date display, cancel/save-for-review, accept/edit/reject, save failure preserving review state, unresolved-provider retry, duplicate inspection and accepted-event deep-link/modal/canvas focus with conflicting filters. Candidate/review panels fit 390px and 320px; an existing unrelated persona-lens control still causes 9px page overflow at 320px. No production writes, live/paid provider calls, dependency additions or migrations; live extraction quality is not established.

#### A08 validation and behavior

- Traced the existing governance capture, Statement, Signal and event repositories. The disconnect was inconsistent view scope, not a missing regulatory storage/extraction pipeline. Added shared knowledge-scope resolution: selected competitors plus independently included regulators; explicit `market=0` excludes regulators even under All. No applicability relation is inferred or copied.
- Added labelled include/hide controls across Exploration and Context, preserving the setting across tabs, filters and navigation. Reading, chat candidate extraction and gap search validate the same setting before provider calls. Context insights, briefs and dossiers follow it; the positioning matrix remains competitor-only.
- Regulatory update/evidence panels follow stored source citations into eligible Statements, accepted Signals and accepted/proposed/rejected dates. Exact source/Signal filters run before limits. Links preserve competitor selections, explicitly reveal regulatory context and return to the same source/update; archived regulator event links enable read-only history. Failed connection reads are logged and shown as Unavailable.
- Reused A07's cited reading -> proposed event -> explicit review -> focused Context market-lane flow. Publication and effective dates are separate; metadata-only publication dates cannot supply regulatory effectiveness. Triage new/assessed/archived never accepts an event or suppresses preserved facts. Evidence archive excludes new reading without erasing accepted history; exact duplicates do not multiply eligible Statements/updates.

Validation:

```sh
npx tsx --test tests/context-timeline.test.ts tests/regulators-navigation.test.ts tests/retrieval-coverage.test.ts tests/evidence-reading.test.ts tests/scope.test.ts tests/working-context.test.ts
# Passed: 64/64, including real D1 capture -> cited reading -> proposals -> review ->
# Signals/Timeline/source connections; scope on/off, date grounding, triage, duplicates,
# evidence/company archive, loader source filters and explicit connection-read failures.
npx tsx --test tests/signals-stage.test.ts tests/statements-chat.test.ts
# Passed: 28/28 supporting Signal/stage/reading regressions.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Same six baseline diagnostics in untouched tests/production-smoke.test.ts and tests/signals-stage.test.ts; no new diagnostics.
```

Changed-file ESLint (including new modules) and `git diff --check` passed. Local browser validation used intercepted reading/extraction with real local evidence and review writes: Dataset -> source-filtered Statements -> cited answer -> proposed effective date -> explicit acceptance -> focused Timeline/source/update links, retained competitor subset, default-proposed exclusion, assessed triage without automatic acceptance, and include/hide across Statements/Evidence/Signals/Timeline. The new connection panel and context control fit 320px. These checks do not establish live model quality. No production writes, paid provider calls, commits, deployments, new dependencies or migrations.

#### A09 validation and behavior

- Added a saved structured briefing-readiness snapshot using migration `0035_brief_readiness.sql`, registered in local setup. Legacy snapshots remain unverified rather than inferred from titles. Only active verified-ready versions enter the ready list; insufficient/unverified/superseded versions retain reasons, dates, provenance and saved downloads. No fallback to superseded output or automatic regeneration.
- Company profiles connect material, pending decisions, accepted knowledge/Signals/events, current composition prerequisites and gap-resolution links. Readiness uses the same 20-evidence / 12-insight input window as composition; counts explicitly disclose that bound. Saved readiness is a generation-time check, not a claim that old facts remain current. Archived companies cannot compose new outputs.
- Activity preserves known work on failed/non-OK/malformed polls, announces stale/unavailable state, retries and clears known work only on a valid empty response. Review counts lead to Issue Center, then exact event/Signal/proposal/scan groups. Dashboards separates current work from completed/failed and archived-company history and exposes result/recovery actions; technical identifiers remain available progressively.
- Source register groups and filters distinguish configured sources from discovered candidates. Exact candidate configure/ignore decisions persist without capture or AI. Promotion reuses matching sources and preserves source class; identical URLs on another company no longer suppress candidates. Unsupported access opens the Sources tab's real add-source form. Source and onboarding labels clarify manual capture versus separately configured regulator schedules.
- Hooks open their supporting insight/evidence. Onboarding and Timeline empty states connect material -> Statements/cited reading -> explicit review -> accepted Context and explain that empty results, event generation and report generation are not completion requirements.

Validation:

```sh
npx tsx --test tests/readiness-recovery.test.ts tests/company-dossier.test.ts tests/context-dossier.test.ts tests/context-timeline.test.ts tests/onboarding.test.ts tests/competitive-intelligence.test.ts
# Passed: 144/144, including real D1 readiness persistence/history, legacy outputs,
# exact source decisions/reuse/no capture/access/archive boundaries and existing reviewed-event flows.
npx tsx --test tests/migration-lint.test.ts tests/regulators-navigation.test.ts tests/working-context.test.ts tests/scope.test.ts
# Passed: 25/25.
npm run db:lint
# Passed.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Only the same six baseline diagnostics in untouched tests/production-smoke.test.ts
# and tests/signals-stage.test.ts; no new diagnostics.
```

Changed/new-file ESLint and `git diff --check` passed. Synthetic local browser fixtures verified current versus legacy/history briefings and no superseded fallback, current prerequisite reasons and recovery links, exact review navigation, failed/malformed activity polls retaining running/review work, successful retry/empty clearing and initial-unavailable state. Real local candidate configure/ignore writes survived reload, source filters submitted correctly, manual recovery found the real add-source form, and campaign hooks opened the exact supporting insight. Onboarding's final step teaches the connected journey without demanding generated objects. At 320px the new source filter form fit within its card and the source table retained local scrolling; this is not a claim that the separate A13 responsive backlog is resolved. AI/provider requests were blocked; existing event acceptance is covered by the connected regression suite and prior A07/A08 browser checks, not a new live-model onboarding experiment. Migration 0035 was applied only to local D1. No production write, deployment, commit or dependency addition.

#### A10 validation and behavior

- Chose the backlog's confirmed-invalidation option, not per-axis-pair map storage. Changing/swapping/replacing axes atomically clears all placements and invalidates pending proposals, including outside scope; returning to an old pair starts empty. Unchanged reselection is a no-op for placement meaning. Controls disclose the workspace-wide reset and require confirmation before writing.
- Free-form edits stay drafts without relabelling the displayed map. Saving them resets placements and clears rubric selection. Rubric endpoints/anchors are inspectable, and manual-only mode cannot generate rubric suggestions. Assessment, topic candidates, generation and review now use the displayed active competitors; generation validates supplied IDs and the axis revision before providers.
- Added numeric initial placement and adjustment, including partial suggestions, using labelled native controls/forms. Selecting a dot opens coordinates without reviewing it; only a drag beyond a small movement threshold saves an adjustment. Saved dots retain arrow-key nudges; pointer previews do not become saved claims before successful persistence. Failed saves restore persisted coordinates; failed removal and failed axis change retain the saved view. A shared map/panel lock serializes mutations rather than allowing out-of-order nudges or concurrent review to overwrite each other.
- Migration `0036_positioning_revision.sql` guards writes against axis changes, including away-and-back changes to the same pair. Stale map writes and exact-proposal conflicts surface explicitly. Placement, proposal state and feedback commit together; failed review or feedback rolls all back. Signal/rubric drift prevents stale accept/adjust; stale suggestions may still be rejected. Scoring results returned after an axis change cannot enter the new map. No prompt, model-selection, dependency or schedule change.

Validation:

```sh
npx tsx --test tests/positioning.test.ts tests/context-manual.test.ts tests/context-dossier.test.ts tests/onboarding.test.ts tests/working-context.test.ts tests/scope.test.ts tests/migration-lint.test.ts tests/readiness-recovery.test.ts tests/company-dossier.test.ts tests/competitive-intelligence.test.ts
# Passed: 159/159, including actual D1 confirmed swaps/replacement/return, unchanged
# reselection, stale revisions, atomic rollback/review, selected-company generation,
# Signal drift, partial/manual mode and a scoring result arriving after an axis change.
npm run db:lint
# Passed.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Only the same six baseline diagnostics in untouched tests/production-smoke.test.ts
# and tests/signals-stage.test.ts; no new diagnostics.
```

Changed-file ESLint and `git diff --check` passed. Synthetic local browser fixtures verified numeric placement and reload persistence, dispatched arrow-key nudging, repeated nudges while a request was held in flight (only one request, axis reset/scoring/edit actions also disabled), failed save/removal rollback, successful removal, draft-label cancellation, failed axis-save retention, confirmed manual-axis reset and empty return to rubric axes, disabled manual-mode rubric scoring, scoped generation request IDs/review cards, selection without implicit review, real local proposal acceptance/adjustment/rejection and a 409 for an old map revision. Native pointer/keyboard activation in the shared non-visible browser was unreliable, so this is not a claim of a complete physical keyboard-only browser walkthrough; DOM activation, native buttons/forms and labelled numeric inputs verified the implementation paths. At 320px the map and new controls fit their card; the pre-existing persona-lens/library header overflow remains for A13. Migration 0036 was applied only locally; scoring was intercepted and no live/paid AI request was made. No production mutation, deployment, commit or dependency addition.

#### A11 validation and behavior

- Every creation field is correctable on the existing persona ID: title, role group, summary, buying roles and segment. The shared create/edit fields use the same constraints; comma-only roles are rejected. Corrections preserve nested ICP details, research, sources, pending/decided proposals, committee contributions and hypothesis status. Aggregate revision checks at the API and conditional repository write prevent stale edits, reviews, archive and restore from overwriting one another. Failed drafts stay visible with explicit conflict/retry feedback and a warning that reload discards unsaved input.
- Defined the duplicate/archive policy: correct an existing profile instead of duplicating it; intentional named variants are allowed and should distinguish their segment/context; never auto-merge. Confirmed archive retains the same ID and full research/decision history as read-only reference, excludes it from active lists/totals/lenses/journey/shared API, and permits revision-safe restoration. Pending work is retained but not counted as active. Legacy JSON without an archive field remains active; no migration or destructive delete was added.
- Reconciled **pending decisions** (pending proposals) and **claims needing validation** (needs-review or missing-source knowledge blocks) across Dataset, library, cards, detail and shared layers. Counts open separate URL-backed queues, including zero-work states; validation filtering uses the same predicate that excludes claims from shared knowledge. Saving a validation proposal opens decisions; it does not validate the claim until sourced acceptance. Rejection preserves the claim's validation need. Existing shared API field names remain compatible.
- The create flow no longer refreshes immediately after navigation, avoiding a successful create being stranded on the library. Persona selectors render the server-known selection and page-specific effect without an empty Suspense fallback. Context reweights Thinking points; Statements sort term matches within their current page; shared layers show persona knowledge rather than claiming a Signal/persona association. Unavailable/archived URL selections are explicit. Header actions wrap so the new descriptions fit at 320px.
- Added an inspectable [documented crosswalk](../README.md#buyer-committee-journey--content-targeting-crosswalk) in persona journey detail and Customer Journey. Committee stages remain distinct from Evidence/Signals content targeting. Internal alignment, business case and sign-off stay unmapped; implementation links to both onboarding and adoption. Related-content links explicitly choose All-company scope and include market context, retain exact content-stage filters through navigation and never imply a persona filter or rewrite either classification system. No model prompt, stage ID, routing, policy or AI-scoring changes.

Validation:

```sh
npx tsx --test tests/personas.test.ts tests/persona-lens.test.ts tests/working-context.test.ts tests/scope.test.ts tests/signals-stage.test.ts tests/context-dossier.test.ts tests/company-dossier.test.ts tests/readiness-recovery.test.ts
# Passed: 83/83. Real SQLite repository/API tests cover full corrections and
# preservation, stale revisions, storage failure without partial writes,
# source-less baseline counts, proposal acceptance/rejection, archive/restore
# with pending history, active shared lists, and exact crosswalk filters.
# Server-render tests cover selected/absent/archived lens values and effect labels.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Only the six existing baseline diagnostics in tests/production-smoke.test.ts
# and tests/signals-stage.test.ts; no new diagnostics.
npm run db:lint
# Passed; no new migration.
```

Changed/new-file ESLint and `git diff --check` passed. Local synthetic browser checks verified create-to-detail navigation, all five corrections and reload persistence, draft cancellation, an actual 409 from a concurrent update with draft retention, failed archive retaining active state/confirmation, confirmed archive/read-only controls, retained pending work, archived library filtering, restored identity/history and active shared-list exclusion. Dataset/library/card totals matched shared API counts (including source-less baseline claims); linked queues contained exactly their work units, sourced acceptance reduced both counts, and an evidence proposal from validation opened decisions. Crosswalk links opened the exact accepted-Signal content stage with All-company scope and no persona filter. Persona forms/queues/crosswalk and the Context selector/header were checked at 320px. Selector changes preserved selected-company and regulatory-context parameters. Local browser automation used DOM activation where native activation was unreliable; this is not a claim of a full physical keyboard-only audit. No production changes, commit, deployment, dependency addition or live/paid AI request.

#### A12 validation and behavior

- Alias, active sender and guide-history reads have independent available/unavailable results. Query errors and rejected reads are logged, never converted into successful empty state. Only affected controls are withheld; unrelated known settings remain usable. Section-local retries reload the current URL. Disconnected capture also offers retry. Quota failures retain a visible section, state that limits were not removed/reset and offer retry.
- Manual guide delivery uses one durable row per owner/type/normalized recipient, atomic service-role reservation and attempt-guarded finalization. A provider rejection or missing configuration is retryable; retries skip successful recipients and new verified recipients remain eligible. Concurrent requests reserve a recipient once. `sent:false` no longer becomes client success. Row-level reads are owner-scoped; authenticated/anonymous callers cannot mutate the ledger or invoke claim/finalize RPCs.
- UI labels distinguish not requested, submission in progress, provider accepted, failed and unknown. A Postmark message ID and success acknowledgement establish **submission**, not inbox delivery. A 15-second timeout, network loss, 5xx, malformed acknowledgement or failure to persist an accepted attempt never becomes safe-to-retry success/failure. Reload status; administrators reconcile unknown/abandoned sending states against provider logs before marking accepted or retryable. There is no automatic stale-reservation expiry or end-to-end exactly-once/delivery guarantee.
- The migration conservatively maps legacy account-wide claims to unknown possible historical recipients rather than inventing success or blindly sending again. Old claims remain intact; their RPC now rejects guide claims so an old app version cannot bypass the recipient ledger during rollout. Post-verification guides share the reservation/finalization mechanism; first-upload and review-ratio nudges are unchanged. The [README](../README.md#settings-and-guide-delivery-recovery) documents coordinated rollout, backfill and operator recovery. No migration was applied to a linked Supabase backend.
- Verification resend announces destination, inbox/spam guidance and 24-hour expiry; auto-verification says no email was sent. Errors do not announce success. No cooldown is currently enforced. Guide instructions use Dataset Files and explicit review/import rather than an obsolete Review destination.

Validation:

```sh
npx tsx --test tests/settings-recovery.test.ts tests/ai-quota-page-resilience.test.ts tests/email-intake-verification.test.ts tests/email-intake-supabase-ui.test.ts
# Passed: 27/27.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Only the six known baseline diagnostics in production-smoke/signals-stage tests.
npm run db:lint
# Passed. The new migration is Supabase PostgreSQL, not D1.
```

An isolated PGlite PostgreSQL execution applied the actual old lifecycle and new delivery migrations and verified conservative legacy backfill, reservation uniqueness, failed retry, accepted/unknown no-resend, attempt-ID compare-and-set, newly added recipients, tenant RLS, authenticated/anonymous mutation/RPC denial, blocked obsolete guide claims and unchanged first-upload one-time behavior. The validator was installed only in the session workspace after the package was unavailable; repository dependencies are unchanged. Provider/API tests use synthetic transports, not live Postmark. Changed-file ESLint and `git diff --check` passed.

Browser validation used the local app for disconnected capture and reload, plus an isolated local harness rendering the actual settings components with runtime session/router boundaries stubbed. The harness verified each alias/sender/guide/quota failure -> reload recovery without setup controls, confirmed guide rejection -> successful retry -> disabled submitted action, announced verification resend, and unknown-outcome resend blocking/status reload. New notices, recipient lists and controls fit 320px without document overflow. Provider endpoints were intercepted; no real email was sent. This is not a claim of live inbox delivery, production-backend migration testing or a full physical keyboard-only walkthrough. No production mutation, deployment or commit.

#### A13 validation and behavior

- Constrained Files tracks/cards with `min-width: 0` and a single zero-minimum mobile track; wide file columns stay inside a named, keyboard-focusable local scroll region. Bulk controls wrap and the label selector is width-bounded even when an option contains a long unbroken label. Screen-reader-only column labels and captions are positioned relative to their local scroll container so they cannot create document-level overflow. Preview titles, original filenames, Markdown URLs and metadata wrap/scroll locally without clipping the only readable copy.
- The native filename button was already present at implementation time; it now exposes selection/destination, visible focus and a real preview handoff. Enter/Space moves focus into the named preview region; **Back to file list** restores the originating filename, including cached/reselected previews, or falls back to the persistent list region when filters remove that row. Filename activation stops propagation to prevent a second row-level open/fetch. Pointer row selection uses the same destination. Existing Source/Markdown/Metadata pressed buttons retain native Tab/Enter/Space semantics. Markdown has a focusable scroll region; loading is announced and failed preview reads expose a retry with stable preview focus.
- ColumnChart retains its visual series and adds a native disclosure with a captioned, row/column-headed table. Every point appears once, including zero days and sub-cent spend. Full ISO UTC dates preserve year context; tooltip and table use identical amount formatting. A scrollable, keyboard-focusable region bounds long periods. Dashboards names USD/UTC; no aggregation, pricing, period, source-privacy, capture, import or label-mutation policies changed.

Validation:

```sh
npx tsx --test tests/accessible-inspection.test.ts tests/dataset-files.test.ts tests/dataset-files-review.test.ts tests/dataset-files-import.test.ts tests/dashboard-format.test.ts tests/cost-periods.test.ts tests/working-context.test.ts tests/scope.test.ts tests/regulators-navigation.test.ts tests/regulators-view.test.ts
# Passed: 72/72.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Only the six known baseline diagnostics in production-smoke/signals-stage tests.
```

Changed-file ESLint and `git diff --check` passed. Component/server tests exercise real rendering, every long-period table row, zero/sub-cent values, cross-year UTC dates and unchanged spend amounts, native preview controls, shrinkable cards and the persistent empty-filter focus destination. Existing A05 capture/preparation and A03/scope/navigation regressions passed.

Local browser checks used the real app for final Dataset/More navigation and an isolated harness with the actual FilesWorkbench, chart, rail shell and built CSS for synthetic stress data (backend/provider requests intercepted). With long unbroken filenames, multiple labels, a long label option, captured subject, bulk selection, original assets, long URLs/senders/categories and each Source/Markdown/Metadata view, both body and document scroll widths equalled viewport width at **320/390/768px**; Files was additionally checked at 1280px. Table scrolling remained local (865px content within 256/326/608px regions). Native Tab/Enter/Space activation, preview view switching, return focus for all three fixture files and the filtered-origin fallback succeeded. Browser focus emulation was required for the shared invisible page; this is not a physical assistive-technology audit. Failed preview -> retry success made exactly two read requests, not duplicate row/button requests. A 90-day chart disclosure opened by keyboard, exposed 90 dated amounts including `$0.0004`, and transferred focus to its scrollable data region without overflow at 320/390/768px. Final real-app mobile navigation retained Dataset/Exploration/Context and More (Dashboards/Settings), with Regulators only in Dataset; both body/document widths matched the viewport.

No production mutation, deployment, commit, dependency or schema change, real email send or live/paid provider request. Earlier migration/deployment prerequisites remain separate.

#### A14 validation and behavior

- Added human-readable actions for dossier, Signal/event extraction, trend and positioning workflows; fallback labels strip UUID run suffixes. Spend links dossiers and operation-backed runs to existing companies, retaining profile/evidence/proposal links. Rows show company/action/full UTC record time, or explicit unlinked-company/first-usage-in-period context; missing records never invent a company. Repeated company labels use distinct workflow keys, and IDs are expandable technical details.
- Spend and routing retain selected UTC period bounds. Workflow lists disclose top-10 coverage. Renamed successful unit cost to **Cost per successful usage event**; amounts/denominator are unchanged. Current rolling-window quotas are not presented as historical selected-period state.
- Operations explicitly declares workspace/all-date coverage: current work up to 200 by state priority, history newest 50 by creation time, issues latest 50 by last seen. A dedicated history query excludes current active-company work **before** limiting, so current rows cannot starve the history. Counts are the loaded sample, not lifetime totals. Requested and actual started timestamps are distinct, fully shown and UTC-labelled. Exact A09 action links/archived read-only behavior remain.
- Policy review declares its latest-5,000 all-date decision sample and loaded date bounds, retaining coverage in its Markdown. The CLI's distinct local/up-to-20,000 sample is no longer described as the same list; proposals stay read-only.
- Reconciled current README/CI/Personas/email contracts, archive/reliability guidance and both in-app release-note pages. Original plans/identity snapshots are labelled historical/superseded rather than rewritten as delivered features. The consolidated summary inventories updated and retained docs; Notion publication is explicitly manual/unverified.

Validation:

```sh
npx tsx --test tests/dashboard-truth.test.ts tests/cost-lab-clarity.test.ts tests/accessible-inspection.test.ts tests/readiness-recovery.test.ts tests/cost-periods.test.ts tests/dashboard-format.test.ts tests/dataset-files.test.ts tests/dataset-files-review.test.ts tests/dataset-files-import.test.ts tests/scope.test.ts tests/working-context.test.ts tests/regulators-navigation.test.ts tests/regulators-view.test.ts
# Passed: 86/86.
npm run build:vinext
# Passed.
npm exec tsc -- --noEmit
# Failed only on six known baseline diagnostics in production-smoke/signals-stage tests; no new diagnostics.
```

Actual repository/spend SQL tests use isolated SQLite, preserve sums and successful-event costs, exclude out-of-period usage, distinguish repeated company runs/time, handle orphan references and find history behind 60 current operations. Server-rendered tests verify all four coverage contracts. Local browser checks of all four actual dashboard views at 320/768/1280px confirmed correct period/all-date descriptions, date controls only on Spend/Routing and matching body/document/viewport widths. The local fixture has no spend usage, so populated cost identity is verified by real-SQL/rendered-component tests, not claimed as a populated browser drill.

Final changed-file ESLint and `git diff --check` passed. A balanced-link scan checked 239 relative file links across all 18 changed/new Markdown docs with no missing targets (not an external-URL/every-fragment audit). Both updated in-app release-note pages support native keyboard history disclosure without page overflow at 320px, with no console errors after hydration. The delivery summary inventories updated versus retained historical docs. No production mutation, new deployment/commit, paid AI request, real email send, new dependency or A14 schema change. External Notion contents and remote migration application remain unverified.

### A01. Replace scope modes with company selection and reset

**Covers:** UX-01, UX-02, UX-07, UX-08, UX-09, UX-15. **Depends on:** none.

- **Change:** remove the Competitors-only control and introduce the UX-01 legacy-URL migration. Implement All/subset/reset labels and source-selection reconciliation. Preserve scope/local return state through company/insight/evidence links; fix Clear filters so it clears sentiment as well. Hide irrelevant company controls according to UX-09.
- **End state/function:** selecting a comparison changes the same company-owned material everywhere. "Reset to all" reliably broadens company coverage without secretly retaining default source exclusions. Local filters remain visible and independently clearable.
- **Done when:** browser tests cover All -> one -> multiple -> Reset to all, last selection removed, old `scope=others`, no legacy matches, client transitions, detail/back and browser history. Reset restores fresh-load counts in default-source mode; deliberate local restrictions are visibly retained.
- **Start at:** [scope helpers](../lib/scope.ts), [rail filter](../components/rail/rail-shell.tsx), [Statements workbench](../components/rail/statements-workbench.tsx), and the detail/redirect sources in UX-07/UX-08.

### A02. Make retrieval and AI input coverage truthful

**Covers:** UX-03, UX-10. **Depends on:** A01.

- **Change:** scope/filter before limits in repository queries, add completeness/pagination metadata, and expose eligible/read counts and any bounded-retrieval strategy in chat. Validate the server's effective scope rather than trusting submitted IDs. Include regulatory evidence without losing its source identity.
- **End state/function:** a user knows which material supported an answer or candidate and whether relevant material remains unread. An older matching record is not hidden because another company exhausted a global limit.
- **Done when:** integration tests cover 61+ sources, 101+ evidence records and 121+ statements with the relevant item beyond each previous cutoff. UI and server counts agree; excluded material is disclosed, and insufficient coverage cannot look exhaustive.
- **Start at:** the repositories/loaders in UX-10 and [chat handler](../app/api/v1/competitive-intelligence/chat/route.ts).

### A03. Move regulator management and simplify navigation

**Covers:** WF-01 management/migration, UX-12, UX-38. **Depends on:** none.

- **Change:** compose existing regulator management into a Dataset Regulators tab; retain Files, Companies, Sources and Personas. Remove the rail item, update internal/onboarding links and redirect old regulator deep links with their filters. Use compact mobile navigation and accessible tab/selection primitives.
- **End state/function:** all input/source management is in Dataset. Users can still configure regulators, inspect cadence, capture/upload material and triage updates without a top-level regulatory silo.
- **Done when:** old update links land on the same update in the new tab; management/history/cadence are preserved. At 320/390/768px no final content is obscured, and keyboard navigation works through the Dataset tabs and scope controls. No existing scan schedule is reset by this move.
- **Start at:** [Dataset page](../app/(rail)/dataset/page.tsx), [dataset view helpers](../lib/dataset-view.ts), [Regulators workspace](../app/(rail)/dataset/regulators-tab.tsx), [legacy redirect](../app/(rail)/regulators/route.ts), [regulator links](../lib/regulators-view.ts), [rail shell](../components/rail/rail-shell.tsx), [shared interactions](../components/rail/interactive.tsx).

### A04. Remove aggregate market-dossier export

**Covers:** UX-23. **Depends on:** none.

- **Change:** remove the named button and all aggregate-export entry points; trace callers to remove only unused feature-specific dialog/data/serializer/routes. Update related copy and tests. Do not build a replacement export.
- **End state/function:** Context is used to inspect knowledge and Timeline events directly; company dossiers and stakeholder briefings remain available, without a second contradictory Timeline in an aggregate export.
- **Done when:** search/caller inspection and desktop/mobile tests find no reachable market-dossier export action or dangling link. Company dossier, briefing and Timeline regressions still pass. Any retained shared serializer has a real caller and is not deleted merely for containing "dossier" in its name.
- **Start at:** the three export sources in UX-23; inspect actual consumers before removal.

### A05. Make capture and preparation inspectable

**Covers:** UX-06, UX-16, UX-17, UX-18, UX-32, UX-36; WF-02 preparation. **Depends on:** none.

- **Change:** expose received/pending-import/review/error counts; reconcile confirmation copy with behavior; return added/already-present/review/failed counts. Keep manual review provider-free. Add optional AI preparation with inspectable changes. Distinguish stored/text-ready/review/unresolved states; unify display title while retaining the original filename and asset.
- **End state/function:** users can get material into usable, readable evidence and know exactly what was changed, what needs review and where it went. AI speeds up preparation without being mandatory or secretly invoked.
- **Done when:** manual review makes zero provider calls; failed/rejected cleanup leaves originals intact; repeated import reports zero new files. Settings -> received email -> reviewed file -> source preview is connected, including binary assets and partial failures. Resolve R1's intended audience before changing import/search capture behavior; do not infer permission from a company association.
- **Start at:** [Files workbench](../components/rail/files-workbench.tsx), [email import](../lib/dataset-files-import.ts), [title assistance](../lib/dataset-file-titles.ts), and the preview/status sources in UX-16/UX-32.

### A06. Add explicit gap-filling search and cited reading assistance

**Covers:** WF-02 search/understanding. **Depends on:** A02, A05.

- **Change:** let chat identify missing evidence, offer an explicit scoped search, show retrieved sources, and capture selected results through existing review. Offer task-specific actions for reading text and proposing source-grounded Statements. Keep uncaptured search results visually distinct from stored evidence.
- **End state/function:** a user can move from "we do not know" to inspected new evidence and then a supported answer, rather than treating a model guess as knowledge.
- **Done when:** test the entire gap -> approved search -> selected capture -> review -> cited answer journey, plus cancellation, no results and provider failures. Search/cleanup do not run automatically on page load or ordinary question submission. Source-derived Statements remain exact excerpts, and saved results retain their ownership/provenance.
- **Start at:** [evidence chat service](../lib/competitive-intelligence/evidence-chat.ts), [Statements workbench](../components/rail/statements-workbench.tsx), existing source capture/review services referenced in UX-17/UX-19. Discover and reuse existing search integration; this task does not prescribe a new vendor.

### A07. Create reviewed Timeline events from chat

**Covers:** WF-03, UX-21. **Depends on:** A02. A06 is needed only for candidates based on newly searched material, not for existing evidence.

- **Change:** extend the structured chat response with validated candidate proposals and visible input coverage. Reuse candidate persistence/review; add inline Add to Timeline/Edit/Reject/Save for review and a saved-event deep link. Include chat context when explicitly requesting extraction; do not silently scan all workspace text. Decouple setup completion from event creation.
- **End state/function:** chat is a bridge from text understanding to durable reviewed events. Context Timeline is the destination, not a separate chat-only collection.
- **Done when:** all WF-03 acceptance cases pass through UI and server tests. Accepted events survive reload and show the original excerpt; proposed/rejected entries never count as accepted. Retried saves do not duplicate events. Setup can finish without an event or AI call.
- **Start at:** [chat service](../lib/competitive-intelligence/evidence-chat.ts), [event extraction](../lib/competitive-intelligence/event-extraction.ts), [event service](../lib/competitive-intelligence/event-service.ts), [event repository](../lib/competitive-intelligence/events-repository.ts), [Timeline canvas](../components/rail/timeline/timeline-canvas.tsx), and onboarding sources in UX-21.

### A08. Connect regulatory facts and dates across the app

**Covers:** WF-01 downstream integration; UX-09 regulatory contract. **Depends on:** A01, A02, A03, A07.

- **Change:** trace regulator evidence through extraction into Statements/Evidence/Signals and event proposals; remove category exclusions that prevent the requested visibility. Link regulator updates to their downstream objects and back. Present accepted regulatory dates in the market-context lane, with separate include/hide control and no invented company applicability.
- **End state/function:** the same regulatory material can inform a cited answer and a reviewed Timeline date without a user revisiting a separate analytics silo.
- **Done when:** one regulatory fixture flows Dataset -> captured evidence -> Statements -> chat candidate -> accepted Context event with stable provenance. Also test new/unassessed vs assessed updates, publication vs effective dates, company subset with market context on/off, archive and duplicate capture. No triage status automatically accepts an event.
- **Start at:** [Regulators data/view](../app/(rail)/dataset/regulators-tab.tsx), [Exploration loaders](../app/(rail)/exploration/page.tsx), [Context data](../lib/competitive-intelligence/context-data.ts), [market event classification](../lib/competitive-intelligence/events.ts).

### A09. Connect readiness, review and recovery actions

**Covers:** UX-04, UX-11, UX-19, UX-20, UX-34, UX-35, UX-40; D2-D6. **Depends on:** A03, A04, A07 for final cross-flow integration.

- **Change:** use structured output readiness; separate current from superseded/insufficient outputs. Link counts and operations to exact review/results, preserve known activity on poll failure with a stale/error indicator, link hooks to support, and give discovered sources a promote/ignore path. Fix source-recovery URLs and teach the new material -> exploration -> reviewed Context flow.
- **End state/function:** a user sees what is ready, why something is not, and a direct action to resolve it. Empty outcomes are legitimate; no one must generate an event or report just to satisfy a checklist.
- **Done when:** a source-free normal-title placeholder cannot appear ready; a review count opens the exact work; poll failure does not erase known work; source recovery opens the Sources tab; a campaign hook opens supporting evidence. A fresh-user walkthrough reaches a reviewed event and current company output without obsolete Regulators/export instructions.
- **Start at:** sources in the listed findings, especially [Context page](../app/(rail)/context/page.tsx), [activity indicator](../components/rail/activity-indicator.tsx), [source register](../components/rail/source-register-table.tsx).

### A10. Preserve the meaning and persistence of positioning

**Covers:** UX-05, UX-22, UX-30, UX-31. **Depends on:** A01.

- **Change:** bind placements to axis identity or explicitly invalidate them with confirmation, reconcile free-form axes with rubrics, scope suggestions/review, provide keyboard initial placement, and roll back failed saves or mark them unsaved.
- **End state/function:** every plotted position is an intentional, persisted claim about the displayed axes and companies.
- **Done when:** swap/replace/return-to-axes, selected-company suggestions, keyboard-only first placement, rejected save and out-of-order requests retain correct meaning and state.
- **Start at:** positioning sources in UX-05/UX-22/UX-30/UX-31.

### A11. Make personas correctable and review units consistent

**Covers:** UX-24, UX-25, UX-26; D5. **Depends on:** none.

- **Change:** add revision-safe editing of creation fields; distinguish pending decisions from validation-needed claims; label persona-lens effects. Define a documented crosswalk between journey and content stages where meaningful, explicitly leaving non-equivalent stages unmapped.
- **End state/function:** a persona can be maintained without duplication, counts point to real work, and its lens does not imply unsupported filtering or stage equivalence.
- **Done when:** all creation fields can be corrected with conflict feedback; counts reconcile across list/detail; stage/lens labels and linked filters reflect the documented mapping, not an assumed one-to-one conversion.
- **Start at:** persona sources in UX-24/UX-25/UX-26.

### A12. Make settings and delivery failures recoverable

**Covers:** UX-27, UX-28, UX-29, UX-39. **Depends on:** none.

- **Change:** distinguish unavailable settings/quota from empty state, add retries, record guide delivery state per intended recipient, and announce successful verification resend.
- **End state/function:** users never reconfigure existing capture because a read failed, or lose the ability to retry a failed delivery.
- **Done when:** independently failed settings reads, failed send -> retry success, a newly verified recipient, quota failure and resend success produce truthful announced states without duplicate sends.
- **Start at:** settings and lifecycle sources in the listed findings.

### A13. Finish responsive inspection and accessible data views

**Covers:** UX-13, UX-14, UX-33. **Depends on:** none; coordinate shared Files edits with A05.

- **Change:** constrain Files intrinsic grid width, keep table scrolling local, make preview a focusable link/button, and expose spend series as accessible text/table data.
- **End state/function:** mobile and keyboard-only users can inspect the same material and values as desktop pointer users.
- **Done when:** at 320/390/768px, body scroll width does not exceed viewport width with long filenames/labels; keyboard-only preview round trip succeeds; daily values are available without hover. Recheck final navigation with A03.
- **Start at:** Files and chart sources in UX-13/UX-14/UX-33.

### A14. Make operations naming and periods truthful

**Covers:** UX-37. **Depends on:** none.

- **Change:** identify operations by company/action/time, move IDs to details, and apply the displayed period or explicitly label the view's actual latest-N/all-time coverage.
- **End state/function:** users can distinguish runs and interpret cost/activity periods without decoding IDs.
- **Done when:** rows with different company/action/time are distinguishable; every dashboard view's period label matches its loader/query.
- **Start at:** dashboard/cost sources in UX-37; coordinate review-action links with A09.

### Delivery order and release gates

1. **Contract and removal:** A01-A05; A10-A14 can start independently subject to dependencies above.
2. **Assist and create:** A06/A07; A07 can start after A02 without waiting for search.
3. **Connect and explain:** A08/A09, followed by the complete journey regression below.

Do not mark the new flow complete after shipping just a tab move or candidate cards. It is complete when prepared material and regulator updates can be explored with honest coverage, a cited event can be reviewed/created from chat and reopened in Context, the obsolete export/menu are gone, and retained company outputs still work.

For each work package: update directly related help/copy, add focused unit/integration/browser tests for its acceptance criteria, run the repository's relevant tests and typecheck/build for affected code, and report exact commands/results. Verify the end-to-end journey in a safe test environment with representative seeded data; do not use production scans, AI requests or writes for validation without explicit approval. Resolve R1 before introducing new audience transitions. Reuse existing AI routing/monitoring and event infrastructure; no new platform migration or autonomous research agent is part of this scope.

## Validation performed

Executed:

```sh
node --import tsx --test \
  tests/scope.test.ts \
  tests/onboarding.test.ts \
  tests/company-dossier.test.ts \
  tests/context-dossier.test.ts \
  tests/context-manual.test.ts \
  tests/context-timeline.test.ts \
  tests/positioning.test.ts \
  tests/regulators-view.test.ts \
  tests/signals-stage.test.ts \
  tests/dataset-files.test.ts \
  tests/dataset-files-import.test.ts \
  tests/dataset-files-review.test.ts
```

**Result: 120 passed, 0 failed.** These are existing workflow/regression tests, not proof that the audited UX paths work. Several failures above are specifically missing cross-surface/browser assertions.

No application behavior was modified. No production deploy, provider invocation, failure injection or cross-account test was performed. Build/full lint were not needed for a documentation deliverable. The local preview was stopped after the user supplied production; initial local schema errors were repaired with the existing local setup script after a local-state backup and are not counted as production defects. The decision/backlog revision is documentation-only; the 120 passing tests above belong to the original audit and do not validate the unimplemented target flow.

## Minimum regression scenarios for the fixes

1. Scope matrix: All / one company / multiple companies / archived company across Files, Evidence, Statements, Signals, Context and map; legacy `scope=others` migrates without widening; regulatory/shared panels announce their separate scope.
2. Client transitions: subset -> Reset to all, All -> subset, last selection removed, deliberate source subset, persona changes, tab changes, detail/return and browser back/forward.
3. Coverage thresholds: 61+ sources, 101+ evidence items, 121+ chat statements, older matching records beyond a global limit.
4. Review round trip: header count -> exact pending set -> accept/edit/reject -> destination and consistent counts.
5. Readiness: legacy placeholder, insufficient current output, superseded-only output, current cited output and stale output.
6. Files: keyboard preview, binary retained-source preview, consistent title, repeat import, duplicate, unmatched company and batch partial failure.
7. Map: axis changes, keyboard first placement, failed save, overlapping saves, stale suggestions and scope-limited assessment.
8. Capture/settings: each failed read, resend success, failed guide delivery then retry, new verified recipient, disconnected identity.
9. Mobile: 320/390/768px with long names, labels, wide tables and open dialogs; no hidden last action or page-level overflow.
10. Output semantics: no market-dossier export entry point; retained company dossiers/briefings work; accepted events vs optional evidence chronology remain distinct; source links from hooks, visible answer coverage and explicit AI/manual consent.
11. Regulatory migration: old filtered `/regulators`/selected-update links -> Dataset Regulators; preserved cadence/settings/triage/history; no standalone rail item; captured facts visible in Exploration and accepted regulatory dates in Context's labelled market lane.
12. Chat event lifecycle: cited text -> candidate -> inline edit/accept -> persisted Context event -> source; proposed/rejected, month-only/ambiguous dates, future deadlines, date windows, publication/effective dates, filtered destination, duplicate retries and failed saves.
13. AI-assisted gap filling: deterministic/manual preparation -> optional inspectable cleanup -> insufficient answer -> explicitly approved search -> selected source capture/review -> supported answer/candidate. Test no-result/error/cancel paths and preserved originals/ownership.
