import { currentWorkspace } from "../workspace/server";
import { removeInheritedBaseline } from "./baseline";
import { PersonaRepository } from "./repository";

const prepared = new Map<string, Promise<void>>();

/** Members never inherit the admin's persona baseline; it is cleared once before their first persona query. */
function memberReady(workspaceId: string, db: D1Database) {
  let pending = prepared.get(workspaceId);
  if (!pending) {
    pending = removeInheritedBaseline(db).then((outcome) => {
      if (outcome) console.log({ event: "personas.inherited_baseline_removed", workspace: workspaceId, ...outcome });
    }).catch((error) => {
      // Try again on the next request rather than leaving the admin's documents in place.
      prepared.delete(workspaceId);
      console.error({ event: "personas.inherited_baseline_removal_failed", workspace: workspaceId, message: error instanceof Error ? error.message : "Unknown error" });
    });
    prepared.set(workspaceId, pending);
  }
  return pending;
}

export function getPersonaRepository() {
  const workspace = currentWorkspace();
  if (workspace.role !== "member") return new PersonaRepository(workspace.db);
  return new PersonaRepository(workspace.db, () => memberReady(workspace.id, workspace.db));
}
