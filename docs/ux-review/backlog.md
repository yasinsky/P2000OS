# User Experience delivery backlog

Status at kickoff, 3 December 2026: all items planned unless explicitly marked for verification. Priorities: P0 blocks a trustworthy S1 outcome; P1 completes core usability; P2 extends the validated pattern. Each implementation slice must record its owner, commit, test evidence and disposition here. Source code references are investigation starting points, not confirmed root causes unless stated.

Session shorthand: [part 1](sessions/2026-12-03-S1-competitor-move/session.md), [part 2](sessions/2026-12-03-S1-competitor-move-2/session.md), [part 3](sessions/2026-12-03-S1-competitor-move-3/session.md). Preserve these observations even where implementation has since changed.

## Foundation and first complete journey

### UX-01 Orient and return — P0 — T5

**In progress:** the first slice implements dossier section ownership, dossier version/citation return paths, Files filter/preview restoration and named regulator destinations. Populated desktop walkthroughs passed. See the [implementation and validation record](implementation-navigation.md) for remaining coverage; UX-01 is not yet closed across every route and viewport.

Evidence: [silent switch](sessions/2026-12-03-S1-competitor-move/session.md#say-t-1305), [unnoticed link](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-1042), [dossier rail](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-1816).

Kickoff diagnosis (superseded by #287): `components/rail/rail-shell.tsx` derived ownership from pathname only, so dossier query tabs matched Dataset. The merged slice now uses pathname and tab together. `lib/working-context.ts` already validates local return URLs and restores scope, market context and named return labels. Reuse it.

Acceptance: dossier is Context on direct load, refresh and in-app navigation; company profile is Dataset. Cross-section links have descriptive destination labels. Evidence round-trips preserve tab, company, filters, selected record and available scroll anchor. Browser Back/Forward works. Invalid return URLs fall back locally. Cover Dataset Files → evidence → Back and Context dossier → evidence → Back. Include all six expected-missing graph edges in the navigation audit.

### UX-02 Show action progress and durable results — P0 — T3

**In progress:** the Timeline candidate slice adds request recovery, replay protection, persisted review outcomes and explicit destinations. See the [implementation and validation record](implementation-action-feedback.md). Dossier recomposition now follows the contract (request ID, status retrieval, persistent outcome with exact version link; see the delivery record). Persona evidence save also follows it (server read-back, persistent notice). Source Capture also follows it (request ID, saved outcome, honest result message with an evidence link). Document capture/Backfill execution remains open (UX-17). Reject labelling, simulated provider failures (unavailable, quota, blocked, timeout) and keyboard/focus/announcement/24px/375px checks on the touched flows are recorded in [review wording and accessibility](implementation-review-wording-a11y.md); a screen-reader pass was not done.

Evidence: [candidate start](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-0727), [result uncertainty](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-1206).

Kickoff diagnosis: `components/rail/chat-timeline-candidates.tsx` already had busy/error state, partial retry and transient accepted-result handling, but these did not make the observed journey clear. Commit `d32e96d` in PR #288 adds operation recovery and persisted review outcomes; inspect the delivery record before changing it.

Acceptance: immediate visible start; refresh resumes or retrieves status; success shows counts with units and an exact destination; no results has a distinct explanation. Partial failure identifies saved and unresolved items. Repeated activation/retry creates no duplicate events. Reject and Accept produce different persisted outcomes. Show the authoritative server result, not inferred success from a button becoming enabled. Use accessible status announcements. Extend the contract to Capture, Recompose and persona proposal save.

### UX-03 Make review language unambiguous — P0 — T3, T6

**Partial overlap with UX-02:** PR #288 labels Proposed and the rejection control in the candidate panel. `reviewStatus` now gives one name and a Timeline-presence hint per state (AI, unreviewed / Proposed / Accepted / Rejected); the company review queue, activity bar, Issue Center, candidate summary and Files status now use Proposed and name their unit (see [review wording](implementation-review-wording-a11y.md)). Trends and thinking points remain to align (UX-07).

Evidence: [Irrelevant looks like a default verdict](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-0926).

Code: `CandidateReview` initializes a rejection reason to `irrelevant`; that does not prove candidates are actually rejected. Review `auto-filed-controls.tsx`, timeline event modal and shared review-queue components.

Acceptance: a candidate is clearly Proposed; the reason field is presented as a rejection control. AI-filed/unreviewed, human-confirmed, proposed and rejected have consistent explanations. Count sets, decisions and events with explicit units. User can explain whether an item is already on the timeline before acting. Avoid reimplementing the November review-state plan without checking current code.

### UX-04 Verify capture and evidence trust — P0 — T1, T6 — verify existing fixes first

Evidence: [held source and failed Capture](sessions/2026-12-03-S1-competitor-move/session.md#say-t-1007). Historical scope: November B1/B3/B8 in [fix plan](../ui-ux-fix-plan-2026-11-28.md).

Main already contains `54868f4`, offering identity confirmation instead of a Capture that fails for held sources. Verify this state before opening another fix. Inspect source register, capture-quality handling, monitoring status and evidence eligibility.

Acceptance: held source explains why and offers the appropriate resolution; 400/network failures remain visible. Successful check, failed check, no configured source and unavailable state differ. Error/login/challenge pages cannot silently supply trusted answers. Any supported override is explicit and recorded. Never equate “new scan finished” with “new competitor event.” This is a gate for UX-05 and UX-08.

### UX-05 Expose what changed — P0 — T1

**In progress:** first slice shipped in PR #289 as Context › Changes: per-company accepted changes for an explicit period, coverage-aware empty states, and links from Dataset and the dossier. Diagnosis found uncited accepted events silently excluded from the dossier. Second pass: repeated mentions fold into one change with all sources, implications are shown only as recorded and labelled, ranked insights are listed, and the dossier discloses uncited events it leaves out. See the [delivery record](implementation-what-changed.md). Since-last-viewed is built per person (migration 0073, explicit Mark as seen; see the delivery record). Keyboard/screen-reader checks remain.

Evidence: [missing competitor overview](sessions/2026-12-03-S1-competitor-move/session.md#say-t-1138), [empty dossier](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-1421).

Code: `lib/competitive-intelligence/dossier-composition.ts` already builds `what_is_changing` from events in a time window and recent insights. Trace retrieval, acceptance, date handling and readiness gates with a fixture; the section is not merely an unimplemented UI placeholder.

Acceptance: Context shows per-company changes for an explicit period; Companies and dossier link to it. Each change includes date precision, review status, supporting evidence and a concise implication with uncertainty. Distinguish no changes from stale/failed/no-data/filtered results. Duplicate mentions group under one change while retaining sources. Dossier and overview agree on included facts; recomposition cannot manufacture missing evidence. Dependencies: UX-01, UX-03, UX-04; durable result behavior from UX-02.

### UX-06 Finish with a cited summary — P0 — T1, T7

**In progress:** first slice shipped in PR #289 (Context › Changes: select changes, write the interpretation, copy with source links and visible success/failure; draft survives an evidence round trip). See the [delivery record](implementation-what-changed.md). AI drafting, direct editing and cross-company summaries remain.

Evidence: S1's unmet outcome and [useful insight structure](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-0246).

Acceptance: the PMM can read change, “why it matters to us,” facts/interpretations, risks and sources; edit or select a concise summary; copy it with usable source links and success/failure feedback. Evidence opens and returns without losing the summary. Every factual claim in the fixture summary is supported; unsupported implications are qualified. Copy is sufficient for the first Slack handoff. No external message is sent automatically. Depends on UX-05.

### UX-07 Give thinking points and trends an ending — P1 — T3

Evidence: [growing thinking list](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-0509), [leaving trends](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-1309).

Code: `components/rail/context-panels.tsx`, `components/rail/timeline/trends-panel.tsx`, related service and persistence. Audit current support before schema design.

Acceptance: Open, Acted on, Dismissed and Deferred are defined for thinking points, with history/reopen and a reason or linked action when useful. Decide whether disposition is personal or shared before schema work. Active list shrinks only after confirmed save; no record is deleted to simulate completion. Trends explain the consequence of acceptance, preserve pending work and offer Keep for review. Deferred items have a visible revisit date or rule. New material can be surfaced without erasing previous decisions. Depends on UX-02/03.

## Ask and correction

### UX-08 One Ask over eligible evidence — P1 — T2

Evidence: [manual excerpt selection](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-0156), [one chat request](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-0446).

Code: `components/rail/statements-workbench.tsx`, `regulators-chat.tsx`, assistant panels and `app/(rail)/exploration/page.tsx`. Establish a shared answer contract before consolidating UI.

Acceptance: ask a useful question without choosing excerpts; regulator questions enter the same conversation with visible scope. Evidence selection remains optional. Natural-language filters are visible and editable; ambiguous scope can be clarified. Answers cite actual eligible records, disclose incomplete coverage and distinguish no match from unavailable retrieval. Retrieval obeys workspace, source-quality and review rules. Evaluate relevant-evidence retrieval and answer correctness on fixed questions; no unsupported completeness claim. Depends on UX-04.

### UX-09 Preserve conversation and scope — P1 — T2, T5

Code inspection: `lib/ask-session.ts` already stores bounded, workspace/scope/evidence-keyed browser-tab snapshots. It is not durable cross-device conversation storage.

Acceptance: evidence drill-down and refresh preserve supported conversation state; changes to scope are explicit, not silently mixed with old answers. New chat clears the intended state. Storage unavailable/full degrades honestly. Define whether future history is tab-local or server-persisted before changing the contract. Verify workspace switching cannot reveal another workspace's conversation. Depends on UX-08.

### UX-10 Correct derived attributes — P1 — T6

Evidence: [wrong geography](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-1547), [suggested labels](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0108).

Acceptance: suggested labels include a supporting clue; accept/remove/edit actions are clear. Geography can be Unknown, suggested or user-corrected; page language does not establish market geography. Corrections persist after reload and reprocessing, retain author/time/source provenance, and can be reverted. Surface downstream update status if summaries or indexes are stale. A signal confirmation must not imply all inferred attributes were verified. Inspect `geo-pill.tsx`, Files metadata and signal review APIs.

### UX-11 Make evidence useful to read — P1 — T4, T6

Evidence: [raw homepage](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0513), [titles and meaningless IDs](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-1717).

Acceptance: deterministic title fallback uses known source/company/date where available without inventing a title; user can rename derived display title. Show concise source summary, detected themes and human-readable linked outputs; original content remains accessible. Explain unsupported preview and offer text/source fallback. Generated summaries are identified and cited. Failed preview cannot look like empty evidence. Inspect `files-workbench.tsx` and evidence detail page.

### UX-12 Turn hints and annotations into explicit actions — P1 — T6

**In progress:** first slice built: Suggest persona update from a signal opens a prefilled, editable proposal for a suggested persona; save names its review destination; the evidence page shows proposal status and effect; notes are labelled as notes. See the [delivery record](implementation-persona-action.md). Topic mapping, signal back-link and a separate reason field remain.

Evidence: [annotation expectation](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-1702), [persona guesswork](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-2025).

Acceptance: “Suggest persona update” opens a prefilled, editable proposal with evidence reference, quote, proposed relation and reason; save leads to a named review destination. Distinguish note-only annotation from proposed knowledge correction. Display saved/pending/applied status and downstream effects. No silent overwrite of accepted persona knowledge. Depends on UX-02/10; test the wider persona job in UX-20.

## Reading and supporting workflows

### UX-13 Reduce row and operations noise — P1 — T4, T7

Evidence: [company actions](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0652), [archive](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0740), [processing logs](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-1310).

Acceptance: company identity/archive actions are grouped behind a labeled edit/overflow control; archived items are collapsed or separate. Main lists prioritize active relevant content and expose sort order; ignored sources do not unexpectedly lead the default list. Logs and provider selection are in details/settings, while actionable errors stay visible. Controls size to purpose and remain keyboard/touch accessible. Promote company events, keep useful regulator updates and detected themes. Do not hide frequently used review actions just to reduce button count. **Added 4 December (product owner); Files done in PR #289:** on Dataset › Files, a Dismiss link on every row duplicates the row checkboxes; make Dismiss/Archive a bulk action that appears when one or more rows are selected, and apply the same rule to other lists that have both checkboxes and per-row dismissal.

### UX-14 Make dossiers scannable — P1 — T1, T4

Evidence: [wall of text](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-1613), [profile alignment](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-1725).

Acceptance: summary and changes first, profile-aligned groups, repeated report claims grouped without losing citations, expandable supporting detail, section navigation and readable text width. Sticky context does not obscure focused content. Expose composition time, evidence freshness and changes between versions separately. A gap explains what evidence is missing and a relevant action. Inspect `company-dossier.tsx` and composition logic; preserve factual distinctions when collapsing claims. Depends on UX-05.

### UX-15 Clarify filters and comparisons — P1 — T4, T6

Evidence: [matrix](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-0541), [timeline filters](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-0947), [tags and noise](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-2153).

**Added 4 December (product owner); Files and Archive done in PR #289, other lists remain:** pagination belongs inside the card that holds the paginated rows (not above it as loose text), and its links must look like links and say what they do, e.g. "Next 25" rather than "Next files". Acceptance: visible active filters, result counts, clear/reset and precise no-match state; filtered-out and missing data differ. Informational tags do not unexpectedly filter. Group technical tags into PMM-relevant areas while retaining detail; demotion of stock-price noise is reversible and scope-aware. Matrix has readable headings, usable narrow-screen scrolling and Unknown cells rather than misleading blanks. “Summarise for” names company, period and output. Persona highlighting stays intact.

### UX-16 Explain linked regulation — P2 — T1, T7

Evidence: [directive summary](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-0147), [connected steps](sessions/2026-12-03-S1-competitor-move-3/session.md#say-t-0403).

Acceptance: referenced regulation opens a concise source-linked summary with jurisdiction, publication/effective dates, amendment relationships and relevance to the current insight; unresolved facts remain explicit. Connect supported timeline milestones and return to the insight. Refresh from authoritative sources when needed; no invented legal interpretation. Choose inline panel versus new screen after prototype testing, not solely because the graph has a proposed node.

### UX-17 Capture a discovered document — P2 — T3, T6

**In progress:** first slice built (PDF links on a stored page: Capture document with saved status, duplicate pointer, restricted-access next steps, provenance). See the [delivery record](implementation-document-capture.md). Non-PDF files, landing-page following and multi-select remain.

Evidence: [download case study](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0259).

Acceptance: a detected document URL offers “Capture document” with the destination and pending/completed/failed status. Duplicates link to existing evidence; access restrictions and unsupported content explain next steps. Reuse existing discovery and capture policies. Preserve the parent source and link provenance. Do not auto-download every discovered link. Inspect `doc-discovery-panel.tsx` and source discovery flow. Depends on UX-02/04.

### UX-18 Preserve the useful parts — P1 — T7 — continuous gate

Acceptance: regression walkthrough retains detected themes; scannable regulator overview; company events near relevant summary; insight facts/observations/assumptions, risks and evidence; campaign-hook provenance; persona highlighting. Use the six positive anchors in graph T7 as comparison points. Better presentation must not remove evidence drill-down or turn highlighting into an unexpected scope change.

## Channel parity and further discovery

### UX-19 Ask in Slack — P2 — T2

Baseline: [Slack connector documentation](../slack-connector.md) describes intake and explicitly says insight/signal querying is not built; `lib/slack/handler.ts` is an intake-oriented entry point. Revalidate deployed capability separately.

Acceptance: a linked user asks in a bot conversation and receives an answer using the same eligible evidence, scope interpretation and citation contract as web. Follow-up scope stays in its thread; PMM OS links resolve to the authorized workspace. Handle ambiguous identity, revoked access, timeout, Slack redelivery and expired credentials. Verify no duplicate replies and no cross-user evidence exposure in a test workspace. Shared history across channels is a separate decision. Depends on UX-08/09 and integration research.

### UX-20 Validate remaining jobs — P2 — all themes

Run S2 weekly scan, S3 battlecard, S4 persona check and S5 first run from the existing graph. Capture outcomes and friction with timestamp links, rather than inventing observations. Validate proposed navigation labels, lifecycle semantics and acceptable summary detail with additional PMMs. Reprioritize the backlog from observed failures; record new screens/edges only when actually observed or explicitly proposed. Do not call the whole product validated on the strength of S1.

## Historical reconciliation and coverage

The November plan remains background evidence. Its B1/B3/B8 map to UX-04; B2/B7 to UX-03; B4 to UX-15; B5 to UX-13/14; B6/C1 to UX-01. Its older C2–C8 proposals require current-code and scenario verification; this initiative does not mark them fixed or automatically authorize stale implementation details, migration numbers or assumptions.

The canonical 21 S1 steps map below. A step is covered when its recorded problem has acceptance criteria; that does not mean the problem is fixed.

| S1 step | Recorded concern | Delivery items |
| --- | --- | --- |
| 1 | File preview and labels | UX-10, UX-11 |
| 2 | Download case study | UX-17 |
| 3 | Untitled homepage and raw text | UX-11 |
| 4 | Company freshness and row actions | UX-05, UX-13 |
| 5 | Source register, capture provider and ignored sort | UX-04, UX-13 |
| 6 | Identity mismatch and failed capture | UX-02, UX-04 |
| 7 | Cross-competitor changes missing | UX-05 |
| 8 | Useful regulator overview | UX-18 |
| 9 | Silent Ask section switch | UX-01, UX-08 |
| 10 | Excerpt selection and fragmented Ask | UX-08, UX-09 |
| 11 | Archive/Dismiss per evidence row | UX-13 |
| 12 | Candidate extraction feedback | UX-02 |
| 13 | Candidate relevance and review | UX-03, UX-08 |
| 14 | Company detour, uncertain result, event placement | UX-01, UX-02, UX-13, UX-18 |
| 15 | Geography, tags and noise | UX-10, UX-15 |
| 16 | Evidence title, IDs, annotation and button | UX-11, UX-12, UX-13 |
| 17 | Persona update guesswork | UX-12 |
| 18 | Thinking-point lifecycle, matrix, useful hooks | UX-07, UX-15, UX-18 |
| 19 | Insight evidence and regulation summary | UX-06, UX-16, UX-18 |
| 20 | Timeline filters and trend decisions | UX-07, UX-15 |
| 21 | Dossier changes, text and section identity | UX-01, UX-05, UX-14 |
