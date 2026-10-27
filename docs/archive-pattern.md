# Archive pattern

For the CI entities below, **Dismiss = archive**. Their Archive view supports **Restore** or guarded **Delete permanently** after confirmation. Personas use a separate non-destructive archive/restore lifecycle and have no permanent-delete or automatic-merge action. Archived material is excluded from active/shared analysis surfaces; retained history remains inspectable.

| Entity | Archive state | Where to dismiss / see the archive |
| --- | --- | --- |
| Company (incl. regulators) | `ci_companies.status = 'archived'` (sources suspended) | Dataset -> Companies / Regulators |
| Evidence item | `ci_evidence_archive` row (migration 0023; evidence stays immutable) | Dataset -> Files; Exploration -> Evidence; Dataset -> Regulators updates |
| Statement | `ci_statement_dismissals` (statements are derived, so delete is a tombstone) | Exploration → Statements |
| Insight | `ci_insights.archived_at` | Context → Insights |
| Brief | `ci_briefs.archived_at` | Context → Briefs |
| Persona | Revisioned profile aggregate lifecycle; retained research/history | Dataset -> Personas, library/detail; read-only archive with restore |

Code: `lib/competitive-intelligence/archive.ts` (vocabulary, `evidenceActiveSql`, cascade builder), repository `archiveEntity` / `restoreEntity` / `deleteArchivedEntity` / `listArchived` (evidence delegates to `archiveEvidence` / `restoreEvidence` / `deleteArchivedEvidence`), `POST/GET /api/v1/competitive-intelligence/archive`, and `components/rail/archive-controls.tsx` (`DismissButton`, `ArchiveSection`).

- **Exclusion:** every evidence/insight/brief read that feeds analysis filters archived rows (`ci_evidence_archive` for evidence; `archived_at IS NULL` for insights and briefs). Insights of archived evidence leave analysis too, and `analyzeEvidence` refuses archived evidence.
- **Permanent delete** only works from the archive and follows the live foreign-key graph (children first). Evidence deletion uses the guarded path from migration `0023` (refuses items other versions or profile facts depend on). Migration `0025` adds insight/brief/statement archive state and lets an archived company purge clear evidence pointers; `ci_evidence` stays immutable otherwise.
- **Separate contract:** Personas use revision-checked `action: "archive" | "restore"` on their own detail API, not the CI cascade-delete API. Active totals, shared lists, journey/lens choices exclude them; unavailable saved selections are disclosed. See [Personas](personas.md).
- **Not covered by the CI cascade:** sources as a standalone archive entity (they already have an enabled flag), and Supabase-side email records that point at deleted evidence.
