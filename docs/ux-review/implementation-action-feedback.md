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

## Remaining UX-02 work

Extend this feedback contract to Capture, dossier recomposition and persona proposal save. Broaden browser coverage to populated candidate recovery and review round-trips, mobile layouts and assistive technology. UX-03 still covers review language across the other surfaces. This slice does not close either backlog item in full.
