# Notion-ready UI/UX update

**Publication status: prepared, not published.** No Notion connection was available; the user chose manual publication. This draft does not claim that existing Notion content has been read or reconciled remotely.

Publish the overview below to [PMM OS](https://app.notion.com/p/3a46d162c06381afb1cad0537a3f7065) and the detail section to [Competitive Intelligence](https://app.notion.com/p/Competitive-intel-3a86d162c06380f08802f5da06d2efe6). Replace conflicting current-state descriptions, but preserve dated historical plans and release records as history. Repository evidence: [implementation summary](ui-ux-implementation-summary-2026-10-26.md), [audit/validation](ui-ux-audit-2026-10-26.md).

---

## PMM OS overview: connected evidence-to-context workflow

**Status: A01-A14 implemented and locally verified; current production deployment is not verified.**

PMM OS now presents one connected workspace:

- **Dataset** collects and prepares Files, Companies, Sources, Personas and Regulators. The root opens Dataset. Email forwarding is an optional capture channel configured in Settings, not a separate inbox/review application.
- **Exploration** supports source-backed Statements, cited reading and explicitly approved public gap search. Search results remain leads until reviewed capture.
- **Review** is the boundary between proposed knowledge and accepted facts/Signals/events. Preparation, reading, search and acceptance are explicit separate actions.
- **Context** combines reviewed knowledge, Timeline events, regulatory market context, positioning and source-backed outputs.
- **Dashboards** explains spend/routing and operational recovery; **Settings** handles budgets, quotas and recoverable capture configuration. AI Cost Lab is not a separate module.

Company selection uses All, explicit subsets and Reset to all. Competitors-only is removed. Regulators have no separate rail destination; their facts and dates connect across the app. Aggregate market-dossier export is removed; individual company dossiers and stakeholder Markdown downloads remain.

### User value

Users can see what has merely arrived, what is readable, what AI actually read and what was reviewed. Missing information has a deliberate collection path. Dates become Timeline events only after source-backed review. Failures remain actionable rather than looking like an empty dataset, successful save or delivered email.

---

## Competitive Intelligence: A01-A14 delivery detail

### Scope, capture and reading

- Scope and local return state survive connected list/detail navigation. Retrieval applies company restrictions before limits and shows loaded/total coverage.
- Files import previews counts before confirmation. Unmatched/duplicate captures remain inspectable review/dismiss items. Manual review/conversion never silently calls AI.
- Optional title assistance discloses its input/provider/tier/ceiling and changes the title only on application. Original source assets and filenames remain distinct.
- Reading shows the selected bounded input (maximum 120 eligible Statements), citations and omissions. Answer, summary, comparison and supporting-Statement tasks do not mutate the source.
- Public gap search is a separate approved action. Review extracted text before capture; provider summaries and unverified search dates do not become evidence or occurrence dates.

### Reviewed knowledge, dates and regulatory context

- Chat can explicitly suggest Timeline candidates from selected source excerpts. Candidates persist for accept/edit/reject review; uncertain/missing dates stay unresolved. Date precision, future dates, citations and provenance remain visible.
- Accepted events open the exact Context Timeline event/date, with conflicting filters explained.
- Dataset -> Regulators manages sources/triage. The same source links into Statements, accepted Signals and Timeline events, with return links to the regulatory update.
- Regulatory market context is separately labelled and independently hideable, not copied into every selected competitor.
- Setup, output readiness, review and recovery are distinct. Exact review/recovery links and source-backed brief/support paths replace ambiguous generic handoffs.

### Maintainable comparisons and personas

- Positioning axis changes require a confirmed workspace-wide reset of placements/pending suggestions. Returning to old axes does not restore an axis-pair snapshot.
- Manual labels and rubric axes are distinct; company scoring follows displayed scope. Numeric placement works without dragging; revision guards reject stale/late writes and failed saves retain persisted state.
- Persona creation fields are correctable. Archive/restore preserves research/history and excludes archived profiles from active/shared consumers. Intentional variants are allowed; no automatic merge.
- Pending proposal decisions and claims needing validation have separate units/counts. Lens copy states its actual effect.
- Buyer-committee journey stages and content-targeting stages remain different vocabularies with an inspectable related-filter crosswalk, not automatic equivalence or relationships.

### Recovery, accessibility and dashboard truth

- Alias/sender/guide reads recover independently; unavailable data does not become first-run setup. Quota failures stay visible.
- Guides reserve per verified recipient and finalize with attempt guards. Confirmed failures can retry without resending accepted recipients; unknown outcomes require operator reconciliation. Submitted means provider accepted, not delivered.
- Verification resend announces destination/expiry/next steps or explains automatic verification without a send.
- Files uses local scrolling and a keyboard preview/return-focus path; preview failure exposes retry.
- Daily spend offers every full UTC date and formatted amount in a keyboard-accessible table, not just hover tooltips.
- Workflow costs show company (when linked), action and full UTC record time. IDs are expandable details; missing company links are explicit.
- Spend/routing metrics use the selected UTC period. Quotas show current rolling-window configuration/calibration.
- Operations is across all dates: current work up to 200, newest history 50, open issues 50. History filtering happens before the limit and counts cover only the loaded sample.
- Policy review uses the latest 5,000 decisions across all dates, with sample/date bounds. It is read-only, not complete lifetime coverage or automatic policy application.
- Mean successful cost is per priced successful **usage event**, not per completed operation.

### Verification and rollout

The final connected A14 regression command passed 86/86 tests, including actual isolated SQLite spend/history queries, all four rendered dashboard coverage contracts, A09 recovery links and A13 accessible inspection. Production build passed. TypeScript retains six known baseline diagnostics in untouched tests; no new diagnostics. Detailed action-specific browser/test evidence is in the repository audit.

Before deploying, reconcile the existing D1 migration chain including A09 `0035_brief_readiness.sql` and A10 `0036_positioning_revision.sql`, plus A12 Supabase `20261026210000_email_intake_guide_delivery.sql`. The user reported SQL success for A12; remote target/application was not independently verified. A11/A13/A14 add no migration.

No new production deployment, real email send or paid/live AI request was made for A14. Notion publication is a separate manual step; publishing this update does not establish deployment acceptance.
