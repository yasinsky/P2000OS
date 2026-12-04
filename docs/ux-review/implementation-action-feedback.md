# Timeline candidate action feedback and recovery

3 December 2026. Owner: Codex. Branch: `initiative/ux-action-feedback`, based on main `05321ee`, which merged navigation commit `f5a0b47` through [PR #287](https://github.com/yasinsky/P2000OS/pull/287). Status: first UX-02 implementation slice, not deployed. Implementation commit: `d32e96d032a37e921de42fb305ce0eb6dc3a9593`, [PR #288](https://github.com/yasinsky/P2000OS/pull/288). See the [handoff](handoff.md) for current verification and next decisions.

## Behavior changed

Ask's Timeline candidate panel saves opaque request references before starting extraction. Restoring a conversation or standalone candidate selection retrieves the saved operation and event states; it does not automatically start another extraction. The existing unique operation correlation key ensures simultaneous or replayed requests share one run. This requires no migration.

The panel announces progress and counts candidates awaiting review, accepted events, rejected candidates, organisations without new candidates, and unfinished work. Zero-value counts are omitted. An interrupted response triggers a status read. Running operations are checked every five seconds while the panel is open; after fifteen minutes without progress, the result explains that the run stalled. A failed status read leaves recovered work visible and disables extraction retries until status is checked successfully.

Only unfinished organisations are eligible for continuation. An organisation with no saved operation reuses its request identity; an explicit retry of a failed or stale run gets a new identity. Earlier attempt references remain available so saved candidates and decisions are not hidden by a later empty or failed attempt. Server-side event deduplication remains in force.

Candidate review renders the stored Proposed, Accepted or Rejected state after return. Edits resolve to the saved replacement event. Accepted events link to their exact Timeline destination; regulator destinations retain market context. Proposed candidates clearly say they are not yet on Timeline. The rejection reason is labelled as a rejection control. The queue link says “Saved for review,” rather than suggesting another save is needed. Evidence and queue links preserve the Ask return context. Archived companies remain readable and cannot be reviewed here.

## Persistence and boundaries

- Operation and review state lives in the current workspace database. `GET /api/v1/competitive-intelligence/chat/events` reads it without calling AI or accepting events; responses are not cached.
- `POST` accepts an optional UUID request identity. Updated clients always send it; older callers retain their existing contract.
- Browser-tab storage retains the input selection and request references, separated by workspace, question, scope and selection. Ending the browser session loses those references; the company review queue and accepted Timeline events remain durable. A storage failure is disclosed instead of promising reload recovery.
- Recovery provides stored operation messages and current event decisions. Individual extraction validation-rejection details returned by the original response are not persisted by the existing operation schema and are not reconstructed on reload.
- This is request-owned execution, not a background-job system. Reload can retrieve running or stalled status; it cannot guarantee an interrupted HTTP request keeps executing.

## Verification

- Focused lifecycle integration tests cover concurrent/replayed requests, no additional model call on status recovery, unresolved and missing organisations, stale operation progress, partial review, accepted/rejected outcomes and edited replacement IDs.
- Storage and rendered-component tests cover standalone selection restoration, workspace-separated references, unavailable storage, exact accepted-event links, regulator context, archived companies, concise counts and retained results across retries. Provider calls in tests are mocked.
- Safari against `http://localhost:3001`: opened the standalone approval panel and refreshed. The panel and selection returned with approval unchecked and extraction disabled. No external AI extraction or production write was performed.
- Final serial verification under Node 22: 58 tests passed, zero failures (`ask-session`, `chat-event-session`, `context-timeline`, `company-dossier`). Changed-file ESLint, migration lint and `git diff --check` passed. Repository-wide TypeScript checking still reports existing diagnostics; the checked output contained no diagnostics in the changed implementation or test files. No production-build claim is made.
- Full-suite attempts with the default runtime, bounded concurrency and CI's Node 22 runtime encountered Miniflare `fetch failed` errors while applying migrations in fixture setup, before application code ran. The same dossier tests passed in isolation. Those failing/stalled attempts were stopped; no passing full-suite result is claimed for this slice.

## Populated browser walkthrough (3 December 2026)

Local app from the `ux-review-handoff-context` worktree on `http://localhost:3000`, local D1 loaded with `db/dev-fixture.sql` and the new `db/dev-fixture-ux-candidates.sql` (Northwind: one proposed, one accepted, one rejected candidate for request `11111111-1111-4111-8111-111111111111`; Tangelo: a failed run; Reg Authority: no saved run). The request reference was written into tab `sessionStorage` under the panel's `…:events:` key, then the page reloaded. No AI call or external write.

- Recovery rendered each outcome from the database: counts line (1 awaiting review, 1 accepted, 1 rejected, 2 unfinished organisations), Proposed / Accepted / Rejected states, the Tangelo failure message and the "No saved run found" message.
- Accept via Add to Timeline → Confirm: status changed to Accepted, survived a reload, and its link opened the exact event modal on Context → Timeline (scope retained). Browser Back restored the panel with the updated counts.
- Findings fixed in this slice: undecided candidates sorted last (now first); decided candidates repeated "Verify occurrence … before acceptance" (now shown only while proposed).
- Decision (product owner, 3 December): add an in-app return. The accepted-event link now carries `returnTo` (Exploration, with the Ask scope); the Timeline tab validates it with `localViewHref`, and the event modal shows "← Back to Exploration" when no event trail is active. Verified in the browser: the link renders, and following it restores the panel with the same counts. `returnTo` is still only honoured for validated local views.
- Not exercised: keyboard focus/status announcement, narrow layout, partial retry in the browser, and the Reject path.

## Dossier recomposition (second UX-02 surface)

Applied the same contract where it fits, without a migration. `POST /api/v1/competitive-intelligence/companies/:id/dossiers` accepts an optional `requestId`; the `dossier_composition` operation uses the unique correlation key `dossier-compose:<requestId>:<companyId>`, so a replayed or simultaneous request joins one composition. `GET …/dossiers?requestId=` reads the saved outcome (not started, running, stale after 15 minutes, failed, or succeeded with version and no-material-change flag) without composing or calling AI. Requests without an ID behave as before.

The Compose/Recompose button saves its request reference in tab storage before the POST. After a lost response or refresh it reads the status instead of composing again, shows a persistent polite status with a link to the exact version (and "no material change" when true), polls every five seconds while running, and offers "Compose again" after a failure. A successful direct response clears the reference; the new version is then the durable result. Execution is still request-owned, not background.

Verified: `tests/company-dossier.test.ts` (23 passing; replay shares one operation and version, status reads never compose, failed and stale operations recover). Browser, local D1: a POST whose response was dropped produced exactly one new version (2 → 3), showed "Version 3 is ready. Open version 3", and the status survived a reload; a normal Recompose produced version 4 marked no material change and cleared the reference. Not exercised: a real provider failure in the browser, keyboard/announcement checks and narrow layouts. After a direct success the address bar showed `?tab=dossier` without `&version=`; this matches the previous push target and was not investigated.

## Persona evidence save (third UX-02 surface)

Traced to `components/persona-detail.tsx` → `POST /api/v1/personas/:id` (`addProposal`, optimistic `revision`). Findings: after "Save for review" the success notice was set and then lost, because the page key includes the revision and queue, so the router update remounted the component; and a lost response followed by a retry hit a revision conflict whose only advice was a reload that discards the draft.

Changes, no migration and no API change: `save` reads the server copy back after a failure; `findSavedProposal` / `proposalOutcome` (in `lib/personas/knowledge.ts`) decide whether the change already landed, in which case it counts as saved; otherwise the persona refreshes in place and the draft is kept. The saved proposal's ID travels in `?saved=`, so the notice "Saved for review: … waiting in Human review · proposal decisions (N pending decisions)" is derived from the server copy and survives the remount and a reload. Accept and reject notices name the proposal and its actual outcome.

Verified: `tests/personas.test.ts` (17 passing across persona tests, including recognising a lost save). Browser, local D1: a save whose response was dropped showed the pending decision and the persistent notice; a reload kept it; Accept then showed "Accepted: … is now shared knowledge". Not done: the prefilled "Suggest persona update" action from a signal (UX-12), keyboard/announcement checks, narrow layouts, and a stale-revision conflict in the browser.

## Capture (fourth UX-02 surface)

Traced to the Capture / Capture now buttons (Dataset › Sources and the company Sources table) → `POST /api/v1/competitive-intelligence/sources/:id/scan` → `scanSource`. The server already records a `source_collection` operation and an operational issue, and `claimSourceScan` stops two scans of one source. Gaps: the button always said "Source check completed." whether evidence was added, the page was unchanged or the scan failed softly; it linked nowhere; and a lost response or refresh left nothing to read back.

Changes, no migration: `POST …/scan` accepts an optional `requestId` (correlation key `source-scan:<requestId>:<sourceId>`); a replay returns the saved outcome without fetching. `GET …/scan?requestId=` reads it (not started, running, stale after 15 minutes, failed, blocked, unchanged, captured, with the evidence ID). The new `CaptureSourceButton` saves its reference before the POST, recovers after a lost response or refresh, polls every five seconds while running, and says what happened: "New evidence collected" or "Checked: the source is unchanged … no new evidence was added", each with an "Open evidence →" link, or the failure with its existing fix link and "Capture again". Requests without an ID behave as before.

Verified: `tests/listing-crawl.test.ts` (8 passing; a replay shares one run, fetches nothing and adds no evidence; an unchanged page is reported as unchanged; a request belongs to one source). Full serial suite under Node 22: 1194 passed, 0 failed. Browser, local D1: a real capture of the unresolvable fixture host showed the failure with "Capture again", the failure survived a reload, and a capture whose response was dropped read back the saved outcome. Success and unchanged states are covered by the service tests, not the browser. Known gap: the recovered failure shows the stored operation message ("The live source did not produce useful evidence."), which is more generic than the live one ("The source could not be fetched."). Not exercised: keyboard/announcement checks, narrow layouts, and Backfill and document-capture buttons (UX-17).

## UX-04 check and UX-03 vocabulary (3 December 2026)

**UX-04, held source (existing fix `54868f4`), verified in the populated fixture:** the Tangelo row shows Blocked / "Held: may be another organisation", the register note, and "Capture is paused until you confirm this page belongs to Tangelo" with "This is the right organisation"; no Capture button is offered. The Northwind row shows a real failed capture with its message and "Capture again", distinct from the held and unchecked states. The confirm action was not clicked (it writes to the local fixture). Other UX-04 states (error/login/challenge pages as evidence, override recording) were not re-verified here.

**UX-03, review vocabulary:** `reviewStatus` (`lib/competitive-intelligence/auto-filing.ts`) is now the single source of the four review states, each with a hint saying whether the item is on the Timeline: **AI, unreviewed** (on the Timeline now; confirm or reject), **Proposed** (not on the Timeline until accepted), **Accepted** (on the Timeline), **Rejected** (not on the Timeline; decision kept in history). The auto-filed state previously had two names ("Filed by AI, awaiting your check" in the event modal, "AI, unreviewed" elsewhere); it is now "AI, unreviewed" everywhere, and the event modal shows the hint beside the state. Verified in the browser for a proposed event; covered by `tests/auto-filing.test.ts`.

Still open under UX-03: the shared review queue and Issue Center use "Awaiting review" and "Needs review" for their own queues; Trends and thinking points have their own states (UX-07); the candidate panel keeps its local wording ("Proposed · not on Timeline yet"), which matches in meaning. UX-03 is not closed.

## Dataset › Files: pagination and bulk dismissal (product-owner feedback, 4 December 2026)

- **Pagination is inside the card it paginates.** The Files card title carries the range ("Files (1–25 of 37)") and Previous/Next sit at the bottom of the card; Archived files pagination sits inside the Archive card. The loose text above the list is replaced by one sentence explaining that filters and selection apply to this page.
- **Links look and read like links.** `ResultPagination` now renders bordered, brand-coloured links that say how many they move to: "Next 25 files →", "← Previous 25 files" (the last page says the remainder, e.g. "Next 12 files →"). This applies to every `ResultPagination` caller (Insights, Statement sources, Evidence, Signals); those pages still render it above their lists, not yet inside their cards.
- **No per-row Dismiss.** Rows keep their checkbox; a header checkbox selects every file on the page; the bar that appears on selection offers Dismiss selected (with Label and Clear). A suspected duplicate now says "Tick it to dismiss."

Verified: `tests/retrieval-coverage.test.ts` (updated labels), related Files tests, and the browser with 37 local files (title, in-card pagination, link style, no row Dismiss, select-all, selecting two files then Dismiss selected took the count from 37 to 35). Not done: bulk dismissal on other lists that mix checkboxes and per-row Dismiss (UX-13 continues), moving the other `ResultPagination` callers into their cards, keyboard and narrow-layout checks.

## Shared action helper and Backfill (UX-02 remaining surfaces)

**Shared helper (`useApiAction` / `ApiActionButton`)**, used by the company profile scan and fact discovery, scan frequency, held-material, regulation candidates, partners, insight status, mark-usable, knowledge removal, company products and others: a response that never arrives is no longer reported as a plain failure. The message now says the outcome is not known, the page is refreshed to show what was saved, and the user should check it before trying again. A 409 (a replay or a decision already made elsewhere) refreshes the page and says so. A new optional `describe(result)` lets a surface say what the server actually did; the company profile scan uses it to say when a scan was already recorded. State-setting actions are idempotent by nature, so this is the recovery they need; it adds no server contract.

**Backfill ("Fill history")** spends capture credits, so it gets the request-ID contract: `POST …/sources/:id/backfill` accepts `{ run: true, requestId }` (correlation key `source-backfill:…`, operation type `source_backfill`), `GET …?requestId=` reads the saved counts, and a replay reads them without fetching or spending credits (and without the monthly-cap check, since it spends nothing). The button saves its reference first, recovers after a lost response or refresh, polls while running, and reports "N pages added, M could not be read" with an "Open files →" link.

Verified: `tests/listing-crawl.test.ts` (9 passing; a replayed Backfill shares one run, fetches nothing and adds no pages; a request belongs to one source). Browser, local D1: with the Accept response on a proposed partner dropped, the lost-response message was announced and the refreshed page showed the partner accepted. Backfill was verified by tests only: the local fixture has no feed or sitemap. Not done: document capture and discovery runs (UX-17), the persona wizard saves, per-surface `describe` messages beyond the profile scan, keyboard/announcement checks and narrow layouts.

## Discovery runs (UX-02, last open surfaces)

Discovery already persists its work as workstreams with a state machine (a repeated search reuses the open workstream; a repeated decision is refused with a 409), so the page itself is the read-back. The gap was the client: six components called `fetch` directly and showed "Failed to fetch" for a lost response, or a bare error for a 409, without refreshing to show what the server saved.

`lib/action-recovery.ts` (`requestJson`, `ensureOk`, `needsRefresh`) gives them one behaviour: a request that never completes says "The response was lost, so the outcome is not known. The page was refreshed to show what was saved; check it before trying again." and refreshes; a 409 appends "The page was refreshed to show the current state." and refreshes; other errors keep their message and code. Applied to the discovery start form (release notes, customer stories, downloadable content), the workstream card (confirm, choose, look-alike, snooze/dismiss, mark shared), the release-notes batch button, the sign-up kit panel, the kit drop zone, and the documentation-discovery panel (which already reloads its overview after every action).

Tests: `tests/action-recovery.test.ts` (3): a dropped request, an unreadable success body, a 409 and other errors. Browser, local D1: with the response to "Find release notes" dropped, the lost-response message showed and the refreshed page listed the workstream the server had created. The 409 path is covered by tests; a stale card could not be reproduced in the browser because the lost-response refresh had already updated it. Not done: a durable status for searches that are still running (they remain request-owned), keyboard and narrow-layout checks.

## Remaining UX-02 work

Candidates, dossier recomposition, persona evidence save and source Capture now follow the contract. Remaining: document capture and Backfill (UX-17), and the original-failure detail that is not persisted. Broaden browser coverage to populated candidate recovery and review round-trips, mobile layouts and assistive technology. UX-03 still covers review language across the other surfaces. This slice does not close either backlog item in full.
