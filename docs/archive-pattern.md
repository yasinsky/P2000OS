# Archive pattern

One rule for every entity: **Dismiss = archive**. An Archive view per entity lets a person **Restore** or **Delete permanently** (after confirmation). Archived items never reach analysis, statements, search, the dossier or briefs.

| Entity | Archive state | Where to dismiss / see the archive |
| --- | --- | --- |
| Company (incl. regulators) | `ci_companies.status = 'archived'` (sources suspended) | Dataset → Companies; Regulators |
| Evidence item | `ci_evidence_workflow_state.review_status = 'archived'` + `archived_at` | Exploration → Evidence; Regulators updates |
| Statement | `ci_statement_dismissals` (statements are derived, so delete is a tombstone) | Exploration → Statements |
| Insight | `ci_insights.archived_at` | Context → Insights |
| Brief | `ci_briefs.archived_at` | Context → Briefs |

Code: `lib/competitive-intelligence/archive.ts` (vocabulary, `evidenceActiveSql`, cascade builder), repository `archiveEntity` / `restoreEntity` / `deleteArchivedEntity` / `listArchived`, `POST/GET /api/v1/competitive-intelligence/archive`, and `components/rail/archive-controls.tsx` (`DismissButton`, `ArchiveSection`).

- **Exclusion:** every evidence/insight/brief read that feeds analysis filters archived rows (`evidenceActiveSql` for evidence; `archived_at IS NULL` for insights and briefs). Insights of archived evidence leave analysis too, and `analyzeEvidence` refuses archived evidence.
- **Permanent delete** only works from the archive and follows the live foreign-key graph (children first). Migration `0023` keeps `ci_evidence` immutable except for rows marked in `ci_evidence_purge` inside one atomic batch.
- **Not yet covered:** personas and sources (sources already have an enabled flag), Dataset → Files dismiss and review queue (owned by the Files review-queue session), and Supabase-side email records that point at deleted evidence.
