// One archive rule for every entity: "Dismiss" archives, an Archive view restores
// or permanently deletes, and archived items never reach analysis, statements,
// search, the dossier or briefs. Pure helpers shared by the repository and the UI.

export const ARCHIVE_ENTITIES = ["company", "evidence", "statement", "insight", "brief"] as const;
export type ArchiveEntity = (typeof ARCHIVE_ENTITIES)[number];
export const ARCHIVE_ACTIONS = ["archive", "restore", "delete"] as const;
export type ArchiveAction = (typeof ARCHIVE_ACTIONS)[number];

export const ARCHIVE_ENTITY_LABEL: Record<ArchiveEntity, string> = {
  company: "company",
  evidence: "evidence item",
  statement: "statement",
  insight: "insight",
  brief: "brief",
};

export type ArchivedItem = {
  entity: ArchiveEntity;
  id: string;
  title: string;
  /** Owning company, when the entity has one. */
  companyName: string | null;
  archivedAt: string | null;
};

export function isArchiveEntity(value: unknown): value is ArchiveEntity {
  return typeof value === "string" && (ARCHIVE_ENTITIES as readonly string[]).includes(value);
}

export function isArchiveAction(value: unknown): value is ArchiveAction {
  return typeof value === "string" && (ARCHIVE_ACTIONS as readonly string[]).includes(value);
}

/** SQL: true when the evidence row aliased `alias` is not archived. Use in every read that feeds analysis. */
export function evidenceActiveSql(alias: string): string {
  return `NOT EXISTS (SELECT 1 FROM ci_evidence_workflow_state aw WHERE aw.evidence_id = ${alias}.id AND aw.review_status = 'archived')`;
}

export type ForeignKey = { child: string; column: string; parent: string; parentColumn: string };

const SAFE_ID = /^[\w.:#-]+$/;

/**
 * Statements that remove `table` rows matching `where` and everything that
 * references them, children first. Self-references are nulled first. Works from
 * the live foreign-key list so new tables are covered without touching this code.
 */
export function buildCascadeDelete(foreignKeys: ForeignKey[], table: string, ids: string[], idColumn = "id"): string[] {
  for (const id of ids) if (!SAFE_ID.test(id)) throw new Error("Unsafe id for cascade delete.");
  const list = ids.map((id) => `'${id}'`).join(",");
  const statements: string[] = [];
  const walk = (current: string, where: string, path: string[]) => {
    for (const fk of foreignKeys.filter((candidate) => candidate.parent === current)) {
      const keys = `SELECT ${fk.parentColumn} FROM ${current} WHERE ${where}`;
      if (fk.child === current) {
        statements.push(`UPDATE ${current} SET ${fk.column} = NULL WHERE ${fk.column} IN (${keys})`);
        continue;
      }
      if (path.includes(fk.child)) continue;
      const childWhere = `${fk.column} IN (${keys})`;
      walk(fk.child, childWhere, [...path, current]);
      statements.push(`DELETE FROM ${fk.child} WHERE ${childWhere}`);
    }
  };
  const rootWhere = `${idColumn} IN (${list})`;
  walk(table, rootWhere, []);
  statements.push(`DELETE FROM ${table} WHERE ${rootWhere}`);
  return [...new Set(statements)];
}
