import { readWorkspaceSetting, writeWorkspaceSetting } from "../workspace-settings";
import { BASELINE_PERSONA_IDS } from "./origin";
import type { Persona } from "./types";

// Migration 0019 seeds the admin's persona prototype into every database it is applied to, which
// put the admin's five personas and 54 source documents (49 of them CVs) into each member's
// workspace. Members start empty instead: this removes that inherited copy once per member
// workspace and keeps anything the member has worked on.

const BASELINE_PERSONA_SOURCE_IDS = ["src-cfo-martha", "src-accounting-max", "src-ir-steven"];
const BASELINE_IMPORT_PREFIX = "src-2026-06-23-";
const SETTING = "personas.inherited_baseline_removed";

export function isBaselineSource(id: string) {
  return BASELINE_PERSONA_SOURCE_IDS.includes(id) || id.startsWith(BASELINE_IMPORT_PREFIX);
}

export type BaselineRemoval = { personasRemoved: number; personasKept: string[]; sourcesRemoved: number; at: string };

/** Idempotent. A baseline persona the member changed (revision above 1) stays, with the sources it cites. */
export async function removeInheritedBaseline(db: D1Database, now = new Date()): Promise<BaselineRemoval | null> {
  if (await readWorkspaceSetting<BaselineRemoval | null>(db, SETTING, null)) return null;
  const placeholders = BASELINE_PERSONA_IDS.map(() => "?").join(", ");
  const rows = (await db.prepare(`SELECT id, revision, profile_json FROM persona_profiles WHERE id IN (${placeholders})`)
    .bind(...BASELINE_PERSONA_IDS).all<{ id: string; revision: number; profile_json: string }>()).results ?? [];
  const kept = rows.filter((row) => Number(row.revision) > 1);
  const cited = new Set<string>();
  for (const row of kept) {
    const persona = JSON.parse(row.profile_json) as Persona;
    for (const block of persona.blocks) for (const source of block.sources) cited.add(source.documentId);
    for (const proposal of persona.proposals) cited.add(proposal.source.documentId);
  }
  let personasRemoved = 0;
  for (const row of rows.filter((candidate) => Number(candidate.revision) === 1)) {
    // The revision guard keeps a persona edited between the read and this delete.
    const result = await db.prepare("DELETE FROM persona_profiles WHERE id = ? AND revision = 1").bind(row.id).run();
    personasRemoved += Number(result.meta.changes ?? 0);
  }
  const sources = (await db.prepare("SELECT id FROM persona_sources").all<{ id: string }>()).results ?? [];
  let sourcesRemoved = 0;
  for (const { id } of sources) {
    if (!isBaselineSource(id) || cited.has(id)) continue;
    const result = await db.prepare("DELETE FROM persona_sources WHERE id = ?").bind(id).run();
    sourcesRemoved += Number(result.meta.changes ?? 0);
  }
  const outcome = { personasRemoved, personasKept: kept.map((row) => row.id), sourcesRemoved, at: now.toISOString() };
  await writeWorkspaceSetting(db, SETTING, outcome, now);
  return outcome;
}
