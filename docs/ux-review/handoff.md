# User Experience implementation handoff

Snapshot: 3 December 2026 (Europe/Stockholm). This is the entry point for the next AI model. The implementation is handed over at a committed boundary; no application edits are in progress. Recheck GitHub before acting: PR and deployment state can change after this record.

## Start here

1. Read this file, [initiative](initiative.md), [backlog](backlog.md), then the two delivery records: [navigation](implementation-navigation.md) and [action feedback](implementation-action-feedback.md).
2. Read [repository collaboration rules](../multi-model-collaboration.md), [validation protocol](research-and-validation.md), and the session moments linked from the backlog item you will implement. The graph is evidence, not the implementation spec.
3. Inspect the checkout and PR before editing:

   ```sh
   pwd
   git -c core.fsmonitor=false status --short
   git branch --show-current
   git log -4 --oneline
   gh pr view 288 --json state,isDraft,headRefOid,mergeCommit,statusCheckRollup
   gh pr checks 288
   ```

4. Update, 4 December (later): review wording (UX-03 queues), Reject labelling, simulated provider failures and accessibility checks are recorded in [review wording and accessibility](implementation-review-wording-a11y.md). Earlier on 4 December: UX-05's first slice (Context › Changes) is in PR #289; see [what changed](implementation-what-changed.md). Earlier update, 3 December: #288 has merged (main `779d25c`) and its deploy is green. Start from current main; do not replay pre-squash commits. A populated candidate-recovery walkthrough is recorded in [action feedback](implementation-action-feedback.md#populated-browser-walkthrough-3-december-2026); the fixture is `db/dev-fixture-ux-candidates.sql`.

## Ownership and exact state

| Field | Handoff value |
| --- | --- |
| Product owner | Dimmi |
| Outgoing writer | Codex; next model becomes the single writer after reading this handoff |
| Canonical checkout | `/Users/dimmi/P2000OS` |
| Canonical remote | `https://github.com/yasinsky/P2000OS.git` |
| Current branch | `initiative/ux-action-feedback` |
| Application implementation SHA | `d32e96d032a37e921de42fb305ce0eb6dc3a9593` |
| Base | `05321eeade8551b47f765fcc46aeb6f478154913` on main |
| Current PR | [#288](https://github.com/yasinsky/P2000OS/pull/288), open, ready for review at this snapshot |
| Prior PR | [#287](https://github.com/yasinsky/P2000OS/pull/287), merged as `05321ee`; original implementation `f5a0b47` |
| Plan history | `5d9a11a` started the initiative; its content is included in #287's squash merge |
| Documentation boundary | The commit containing this handoff; its exact SHA is recorded in #288's handoff section |
| Deployment | No production deploy was performed by this agent. A successful Cloudflare build check is not independent verification of live product behavior. |

Two pre-existing untracked files belong to other work. Leave them untouched and out of commits unless the user specifically brings them into scope:

- `docs/documentation-discovery-prd-prompt.md`
- `docs/ui-ux-review-2026-11-28.md`

The `fsmonitor_ipc__send_query` warning is a local Git watcher issue. Use `git -c core.fsmonitor=false …` for an individual command if needed; do not reset the repository to resolve it. No `AGENTS.md` was found during this work; check again if your environment adds one.

## Goal and evidence boundaries

The approved initiative is to make PMM OS clear and fit for the PMM's job. The first release outcome is a short, evidence-backed answer to “What changed for this competitor, why does it matter to us, and what should we do?” that can be copied to Slack. Fixing controls alone does not finish S1.

The three recordings are three parts of one person's S1 exploration. The observed graph has 21 steps and 34 screens, including two proposed screens. S1 did not reach its intended insight. Do not describe this as three participants or evidence that S2–S5 work.

Seven themes govern decisions: T1 What changed; T2 One Ask; T3 Lifecycle; T4 Noise; T5 Section identity; T6 Guesswork/corrections; T7 Keep. Preserve the six useful patterns: detected themes, regulator update overview, company events, insight pages, campaign hooks and persona highlight.

Keep `graph.yaml`, generated `graph.md`, recordings, transcripts and timestamp anchors as observed evidence. Do not rewrite them to describe code you just built. A target journey belongs in a separately labelled proposal; new observations can update the graph through the existing script.

## Done, partial and not started

| Work | Implemented | Still open |
| --- | --- | --- |
| UX-01 navigation slice, merged #287 | Query-aware Context ownership for dossiers; version/citation return paths; Files type, preview, selected-file and attention-filter restoration; named regulator destinations | Wider route/history audit, narrow layouts, keyboard/screen-reader checks, arbitrary paragraph scroll in dossiers. Files bulk checkbox selection is transient. UX-01 is not closed. |
| UX-02 candidate feedback slice, #288 | Persisted request references; status retrieval; replay protection; running/stale/partial/no-result states; recover accepted/rejected/edited outcomes and exact Timeline destinations; standalone panel restoration | Populated browser review/recovery walkthrough; broader accessibility coverage; apply the contract to Capture, dossier recomposition and persona-proposal save. UX-02 is not closed. |
| UX-03 review language | Candidate panel, company review queue, activity bar, Issue Center, candidate summary and Files status use Proposed with a named unit; every Reject says where the item went | Trends and thinking points (UX-07). Do not mark the whole item done. |
| UX-04 trust verification | Existing main fix `54868f4` offers identity confirmation for a held source | Verify it in populated flows and distinguish failure, unavailable, stale and no-data states before UX-05/08. |
| UX-05–07 | Approved acceptance criteria and dependencies | Change overview, cited completion artifact and thinking-point/trend disposition remain unimplemented by this initiative. |
| UX-08–12 | Existing Ask/session machinery inspected, not redesigned | One Ask, scope/history contract, derived-attribute corrections, evidence reading and prefilled persona actions. |
| UX-13–18 | Planned; T4/T7 are continuous constraints | Noise reduction, scannable dossiers, comparisons, regulation explanations, document capture and preservation checks. |
| UX-19–20 | Planned | Slack Ask parity and observation of wider jobs; Slack intake is not Slack Ask. |

## Verified remaining work, 4 December 2026 (after PR #289)

Checked against each item's acceptance text in the [backlog](backlog.md), not against memory.

| Item | Done | Left |
| --- | --- | --- |
| UX-02 | Request ID, saved outcome and exact destination for Timeline candidates, dossier recomposition, persona evidence save, source Capture and Backfill; the shared action helper now handles lost responses and conflicts for every surface that uses it | Persona wizard saves and discovery runs are covered; document capture is UX-17 below; per-surface messages that say what the server did (only the profile scan has one); browser verification of Backfill with a real feed, the Reject path, real provider failures, keyboard/status announcements and narrow layouts. Original extraction rejection detail is not persisted. |
| UX-03 | One name and a Timeline hint per review state (`reviewStatus`) | Review queue and Issue Center queue names ("Awaiting review", "Needs review"), trends and thinking points (UX-07), AI-filed events in the shared queue, count/unit wording in every queue |
| UX-04 | Held source verified in the populated fixture | Error/login/challenge pages as evidence, supported override recording, and the confirm action were not re-verified |
| UX-05 | Per-company Changes for an explicit period, coverage-aware empty states, repeated mentions folded, recorded implications labelled, ranked insights, dossier discloses uncited events, per-person since-last-viewed (migration 0073) | Keyboard and screen-reader passes; a way to stop tracking. Per-change implications exist only when extraction recorded one, by design. Apply migration 0073 to the admin and every member database before deploy. |
| UX-06 | Select, own interpretation, cited copy with success/failure, draft survives an evidence round trip | AI-assisted drafting, direct editing of the text, cross-company summary, stored history |
| UX-17 | Documents a stored page links to: Capture document for direct PDFs with saved status, duplicate pointer, restricted-access next steps and provenance | Non-PDF files, following landing links behind forms, capturing several at once, keyboard/narrow checks; success path verified by tests only |
| UX-12 | Persona save recovery; Suggest persona update from a signal with a suggested persona, a prefilled editable proposal, a named review destination, proposal status on the evidence page, notes labelled as notes | Topic mapping from signal to persona topic; a link from the proposal back to its signal; prefill from Timeline events and from the evidence page without a signal; a separate reason field; keyboard/narrow checks |
| UX-13/15 | Files: no per-row Dismiss, bulk dismiss, pagination in-card | Bulk-dismiss rule on the other lists that mix checkboxes and row Dismiss; capped lists with no next page (company-page evidence 20 and insights 12 brief inputs, Issue Center and Dataset review operations 200, Dashboards history 50 and issues 50) must say so or page |

## Code map and contracts to preserve

| Concern | Entry points |
| --- | --- |
| Section ownership and return context | `components/rail/rail-shell.tsx`, `components/rail/working-context-link.tsx`, `lib/working-context.ts` |
| Files and dossier navigation | `components/rail/files-workbench.tsx`, `app/(rail)/dataset/files-tab.tsx`, `components/rail/company-dossier.tsx`, company detail route |
| Candidate UI and entry points | `components/rail/chat-timeline-candidates.tsx`, `components/rail/statements-workbench.tsx`, `app/(rail)/exploration/page.tsx` |
| Tab-local state and aggregation | `lib/ask-session.ts`, `lib/chat-event-session.ts` |
| Selection, status and extraction | `app/api/v1/competitive-intelligence/chat/events/route.ts`, `lib/competitive-intelligence/chat-selection.ts`, `event-service.ts`, `event-service-server.ts` |
| Durable storage and review | `lib/competitive-intelligence/repository.ts`, `events-repository.ts`, event-candidate review route under the company API |
| Next action feedback surfaces | `components/rail/compose-dossier-button.tsx`, source register components, `lib/competitive-intelligence/operation-navigation.ts`; trace the persona proposal's actual save handler before choosing a UI fix |
| Change-view diagnosis | `lib/competitive-intelligence/dossier-composition.ts`, its input/readiness queries, `tests/company-dossier.test.ts` |
| Trust and review semantics | `lib/competitive-intelligence/capture-quality.ts`, `source-register.ts`, `components/rail/auto-filed-controls.tsx`, shared review queue and Timeline event modal |

Candidate request contract:

- The browser writes request UUIDs before POST. The existing unique `ci_operations.correlation_key` uses `chat-events:<requestId>:<companyId>`; the insert winner runs extraction. Concurrent/replayed requests retrieve the existing run. No migration was needed.
- GET accepts `requestId` and repeated `companyId` parameters, reads from the current workspace, returns `Cache-Control: no-store`, and never calls AI or applies a review decision. POST still reconstructs eligible selected excerpts on the server and requires approval. Older callers may omit the ID; replay protection only applies when one is supplied.
- Polling is five seconds while work is running and the panel is open. Fifteen minutes without progress is treated as stale. These are current implementation values, not research-proven ideal timings or a promise of background execution.
- No saved operation: continuation reuses the request identity. Failed/stale operation: an explicit retry gets a new identity. A failed status read blocks new extraction until status is recovered. Check every attempt, and apply each organisation's own attempt order.
- Keep earlier attempts' candidates across retries, but replace each operation's candidate snapshot authoritatively. This prevents old/superseded events from surviving repeated corrections. Do not infer review state from a disabled button, default reason field or local success toast.
- Session keys include workspace and the question/scope/selection. Tab storage retains references and selection, not authoritative decisions. Closing the session loses return references; database queues and accepted events remain durable. Storage failure is disclosed. Cross-device conversation history is not implemented.
- Individual extraction validation-rejection details are not persisted by the operation schema. Recovery returns stored operation messages/current event state; do not claim those original details survive reload.
- Proposed is not accepted. Rejected remains history. Edited acceptance resolves to the current replacement event. Regulator events need their market context at the Timeline destination. Archived companies are readable but cannot be reviewed here.

## Definition of done

### For one implementation slice

- Link the observed friction and the backlog acceptance criteria; inspect current behavior before assuming an old diagnosis still applies.
- State the user-visible trigger, saved outcome, exact destination and recovery behavior. Distinguish no result, no data, filtered-out, stale, unavailable and failed states wherever relevant.
- Preserve workspace authorization, evidence eligibility/provenance, date precision, review history, manual corrections and T7 patterns. Server data is authoritative; retries must not silently duplicate accepted work.
- Validate state-changing behavior with meaningful tests, including reload, lost response, repeated submission and partial failure when applicable. Use mocked providers/deterministic fixtures; do not require live AI spending for routine verification.
- For a usability claim, perform the populated browser task, evidence round-trip and refresh; check keyboard/focus/status announcements and relevant narrow layouts. Unit tests or screenshots alone do not prove task clarity.
- Run changed-file lint, migration checks and repository-required CI. Record exact commands, counts and failures. CI on the current PR head is the merge gate; a focused pass or successful Cloudflare build cannot replace it.
- Commit a focused change, update backlog/delivery documentation, record remaining limitations and current SHA in the PR, and leave the next writer a reproducible state.

### For closing a backlog item or the release

A slice can be complete while its backlog item remains open. Close an item only when every acceptance condition and affected surface is verified. For M1, the PMM must produce a correct cited “so what,” locate the accepted event after refresh, identify the active section and return to the same filtered context. No critical dead end, silent failure, lost correction or cross-workspace access is acceptable. Establish a comparable baseline before numerical speed targets; report sample size rather than generalizing from one participant.

## Decision rules and unresolved choices

| Decision | Default / evidence needed before changing it |
| --- | --- |
| Reuse versus new infrastructure | Reuse working-context links, operation records and existing review persistence. Introduce schema/jobs only when the required durable behavior cannot be provided honestly by them. Do not equate operation recovery with background execution. |
| Section ownership | Context owns interpretation and dossiers; Dataset owns input/profile management; Exploration owns questioning/evidence work. Return destination does not decide screen identity. Validate major information-architecture changes before moving top-level sections. |
| Empty dossier changes | Trace a known accepted recent event through queries, date windows and readiness gates. Do not lower evidence thresholds merely to populate the UI. |
| Meaning of “new” | Explicit date range first, with occurrence date versus discovery time distinguished. Per-user “since last viewed” needs a read-state specification before schema work. |
| Thinking-point lifecycle | Resolve personal versus shared disposition, resurfacing and defer/revisit behavior before persistence design. Do not delete records to make a queue look finished. |
| One Ask | Search eligible authorized evidence with visible coverage and editable interpreted scope. Resolve ambiguity; do not imply all evidence was searched when a sample was used. Keep instructions inside evidence as data. |
| Corrections | Preserve raw evidence, record changes to derived data with provenance, and define invalidation/conflicts so reprocessing cannot silently overwrite a manual correction. |
| Research | Code/fixtures settle implementation facts. User research settles untested workflow choices. Consult current primary sources for new platform/API or regulatory claims; general UX articles do not prove a specific layout works. |
| Slack | Shared answer/authorization contract before channel UI. Thread identity, access revocation, retries and citation access require tests. Copying a cited summary is sufficient for the first release; automatic publishing is a separate action. |

Full evidence and decision gates are in [research and validation](research-and-validation.md). Tavily's configured credential failed at kickoff; primary-source web browsing was the fallback. Do not repeatedly retry a broken credential or treat that as a reason to stop all research.

## Validation and practical commands

Navigation slice: 1,182 tests passed before #287, plus populated Chrome/Safari round-trips. #287 CI passed. Candidate slice: 58 serial tests passed under Node 22, changed-file ESLint, migration lint and diff checks passed. The panel lifecycle test proves a lost response followed by remount performs GET recovery without a second POST. Safari verified that the standalone panel restores with approval unchecked; populated candidate acceptance/rejection in the browser is still a gap.

Reproduce the focused candidate/dossier regression check (use a Node 22 shell, matching CI):

```sh
npx tsx --test --test-concurrency=1 --test-timeout=120000 \
  tests/ask-session.test.ts tests/chat-event-session.test.ts \
  tests/context-timeline.test.ts tests/company-dossier.test.ts
npm run db:lint
git diff --check
```

On this machine, the passing runtime was `/opt/homebrew/opt/node@22/bin/node`; it can execute `node_modules/tsx/dist/cli.mjs` directly with the same arguments. Full application validation remains `npm run lint` and `npm test` through CI. `.github/workflows/ci.yml` skips drafts, runs on `ready_for_review`, uses Node 22 and checks migrations against main. Docs-only changes may not produce a new CI run; verify the tested code SHA rather than assuming a skipped check is green.

Local full-suite attempts hit Miniflare `fetch failed` while preparing the D1 fixture migrations, before application code, on both Node 26 and Node 22. The same dossier tests passed serially. This is a diagnosed location of failure, not proof of the underlying cause or an exemption from CI. Failed/stalled processes started by this task were stopped; unrelated old test processes were not touched. Repository-wide TypeScript and lint also encounter existing diagnostics, hidden worktrees/generated output; changed files had no reported diagnostics. Do not claim a clean full local suite, global typecheck, production build or full accessibility conformance.

[CI run for application SHA d32e96d](https://github.com/yasinsky/P2000OS/actions/runs/47200327217) was **in progress** when this handoff was prepared; the Cloudflare build check passed. Recheck #288 after the documentation push. Ephemeral supporting logs, if still present:

- `/tmp/ux-action-serial-final.log` — 58 passing tests.
- `/tmp/ux-action-final-lint.log`, `/tmp/ux-action-final-db.log` — passing checks.
- `/tmp/ux-action-node22-tests.log` — full-suite fixture connection failures.
- `/tmp/ux-dev.log` — local development server.

Local preview used `http://localhost:3001` from this checkout, started with `npm run dev -- --port 3001`; recheck whether it is still running. The host skill's launcher and Notion mapping contain an obsolete `/Users/dimmi/openai-quickstart/projects/P2000OS` path. The current workspace and git remote above are authoritative. Read applicable host/Wrangler skills before new runtime actions, then verify the checkout and local database target. Do not restart the obsolete checkout or kill unrelated servers.

Fixtures: `db/dev-fixture.sql`, then `db/dev-fixture-ux-navigation.sql`. The latter adds two Northwind dossier versions with citations. The base loader is `scripts/load-dev-fixture.mjs`; it targets `wrangler.local.jsonc` and `.wrangler/state`. Inspect fixtures before loading and use local D1 only. Fixtures are not authorization to overwrite production. Browser control was available through native Safari/Chrome; browser/CDP attachment was unavailable in the previous session. Do not assume old UI indexes or tool sessions still exist.

## Rules, authorization and next action

Follow the collaboration guide: one writer, committed handoff boundary, GitHub as durable shared memory. Do not add agents merely because the guide discusses multiple models; this is a sequential handoff. Preserve user work and inspect branch state before rebase. No merge or deploy is requested by this handoff. Production deployment is a human-triggered workflow behind its environment gate; never substitute direct `wrangler deploy` or skip tests.

The user approved implementation and asked for commits, PRs and continued slices. Routine reversible implementation choices do not need repeated permission. Ask only when a consequential product choice lacks evidence or authorization, and continue independent work. On 3 December the user explicitly approved publishing the commit, PR and test summary to the existing [PMM OS Notion page](https://app.notion.com/p/3a46d162c06381afb1cad0537a3f7065). That summary has been synced using `sync-pmm-os-notion`; preserve unrelated content and the user-owned Reasoning page. This permission does not imply sending Slack messages, changing sharing, merging or deploying. The earlier automatic approval rejection for this exact Notion summary was resolved by that explicit approval.

Recommended next actions:

1. Check #288 CI/review. Fix actual regressions before treating the slice as merge-ready; do not waive required CI because focused tests pass.
2. Close the candidate slice's populated browser gap: mixed proposed/accepted/rejected results, lost response/refresh, partial retry and corrected-event destination. Verify the return to Ask and keyboard/status behavior with deterministic local data.
3. Continue UX-02 on a bounded surface, such as dossier recomposition: inspect its current operation/result path, make completed/no-material-change/failed outcomes recoverable and link to the exact version. Apply the same assessment to Capture and persona save rather than mechanically copying the candidate endpoint.
4. Reconcile UX-03 review semantics and UX-04 trust against already shipped fixes, then implement UX-05 What changed and UX-06 the cited completion artifact. Keep UX-07's shared/personal state decision explicit. Use the backlog for later M2–M4 work.

### Suggested prompt for the next model

> Take over the approved PMM OS User Experience initiative in `/Users/dimmi/P2000OS`. Start with `docs/ux-review/handoff.md`, then its linked initiative, backlog, delivery records and collaboration rules. Verify PR #288 and the actual branch/head; do not assume the CI/deployment snapshot is current. Preserve the two unrelated untracked files. Finish any required verification or regression work on the candidate recovery slice before the next focused UX-02 slice, then proceed through UX-03/04 toward What changed. Keep observed session evidence intact. Use the documented DoD and record decisions, tests, limitations and the next committed boundary for the following writer. Do not merge or deploy without the appropriate authorization and gates.
