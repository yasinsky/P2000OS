# Navigation implementation and validation

3 December 2026. Owner: Codex. Branch: `initiative/user-experience`. Baseline: `5d9a11a`. Status: first UX-01 implementation slice, locally verified; not deployed. Find the implementation commit by the subject `fix: preserve dossier and Files navigation context`.

## Behavior changed

- A company dossier belongs to Context on direct load, tab navigation and reload. The rail highlight and sticky heading use the same query-aware section rule; the profile remains Dataset. The return destination does not determine ownership.
- Dossier version links, internal item links and evidence citations use the existing working-context link. A citation returns to the exact dossier version and that dossier still returns to its original scoped list. Back labels now name Dossier and Dossiers. A direct dossier link without a saved origin falls back to Context → Dossiers.
- Files remembers its type filter, selected file and chosen preview tab in the URL. Its evidence link carries those values and the selected row anchor. The attention filter navigates through the server-backed list so clearing it can retrieve previously excluded rows. Clear filters also works when the attention query returns no rows. View remounting is keyed to list scope/page/attention, rather than every preview parameter, to avoid discarding work during unrelated refreshes.
- Regulator links explicitly say that Ask and evidence open in Exploration.

## Populated browser checks

Local app: `http://localhost:3001`. The hosting skill's launcher pointed to a different checkout at the old project path; its task-started processes were stopped, and this checkout's `npm run dev -- --port 3001` was used. No production writes or AI calls were made.

Chrome: selected Web type, opened Northwind pricing evidence, restored Metadata through a direct URL, followed the evidence link and used Back. Verified Web remained selected, Northwind scope remained active, the same file was selected, Metadata remained active, and keyboard focus returned to the file row anchor.

Safari: opened Context → Dossiers with Northwind scope and regulatory context hidden. Opened populated version 2, inspected the rail and header visually, switched to version 1, followed an evidence citation, returned to version 1, reloaded, returned to the original Context list, then exercised browser Back and Forward. Company scope, hidden regulatory context, version and nested return destination persisted.

Fixtures: existing `db/dev-fixture.sql`, plus `db/dev-fixture-ux-navigation.sql` for two deterministic dossier versions with a citation to existing fixture evidence. Load only into local D1, after the base fixture. The extra fixture is idempotent and does not compose a dossier through an AI provider.

## Automated verification

- Full `npm test`: 1,182 tests passed, zero failures. The earlier full run exposed two navigation-hook test stubs and an obsolete preview-reset assertion; those were corrected before this passing run.
- Focused render/navigation tests: 31 passed, covering query-aware ownership, version/evidence round-trips, safe return destinations and restored Files rendering. Repeated after the final list-key adjustment.
- Changed-file ESLint: passed. `npm run db:lint`: passed. `git diff --check`: passed.
- Repository-wide `npm run lint` is not green: it traverses unrelated `.claude/worktrees` and generated `.wrangler` output, as well as existing warnings. A newly introduced test lint error was fixed and changed-file lint rerun.
- Repository-wide `tsc --noEmit --incremental false` is not green: it includes nested worktrees and existing diagnostics. It also exposed a remaining reference to the removed local attention setter; that was corrected. No claim of a passing repository-wide type check or production build is made.

## Six expected missing graph links

These are workflow gaps, not all navigation bugs. The observed graph remains unchanged.

| Expected link | Disposition |
| --- | --- |
| Files → discovery for a downloaded case study | UX-17; not implemented in this slice |
| Companies → what changed | UX-05; not replaced by a generic Signals link |
| Signal → persona action | UX-12; prefilled proposal and review destination still required |
| Insight → regulation summary | UX-16; summary content and surface remain planned |
| Thinking point → done | UX-07; needs persistent disposition semantics |
| Timeline candidate → accepted event | UX-02; code already contains an accepted-event link, but durable reload and entry-point clarity still need the lifecycle slice |

## Remaining work

UX-01 remains in progress for a broader audit of cross-section links, browser history across all route variants, narrow-screen and keyboard/screen-reader checks, and exact reading-position restoration in long dossiers. This slice restores dossier version and list context, not arbitrary paragraph scroll position. Bulk checkbox selection in Files remains transient; the persisted selection is the file being previewed.

Next: UX-02 durable action feedback and destination links, then UX-03 review language and UX-04 trust verification before the What changed view. Keep the six positive T7 patterns intact. Update the Notion root's interface notes with the undeployed status; do not rewrite its historical production snapshot.

Follow-up: this slice merged through [PR #287](https://github.com/yasinsky/P2000OS/pull/287) as `05321ee`; CI and the Cloudflare build check passed. The next [Timeline candidate recovery slice](implementation-action-feedback.md) is tracked separately. Live deployment behavior has not been independently verified here.
