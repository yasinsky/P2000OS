import { workspaceDb } from "../../workspace/server";
import { collectStoriesFor } from "./customer-cases-wiring";
import { proposeGatedDownloadsFor } from "./gated-downloads-wiring";
import { runMaintenance, type MaintenanceSummary } from "./maintenance";
import { getDiscoveryRepository } from "./server";

/** Production wiring for the daily discovery upkeep: this workspace's database and the shared finder. */
export async function runDiscoveryMaintenance(): Promise<MaintenanceSummary> {
  const db = workspaceDb();
  return runMaintenance({
    repository: getDiscoveryRepository(),
    now: () => new Date().toISOString(),
    async sourceState(sourceId) {
      const row = await db.prepare("SELECT enabled, monitoring_state FROM ci_sources WHERE id = ?").bind(sourceId).first<{ enabled: number; monitoring_state: string | null }>();
      return row ? { enabled: row.enabled === 1, monitoringState: row.monitoring_state ?? "monitor" } : null;
    },
    async recheckDownloads(workstream) {
      const result = await proposeGatedDownloadsFor(workstream.companyId, { origin: "monthly", refresh: true, onlyNew: true });
      return { proposed: result.candidates.length };
    },
    async collectStories(workstream) {
      const sourceId = (workstream.chosen[0] as { sourceId?: string } | undefined)?.sourceId;
      return sourceId ? { captured: (await collectStoriesFor(sourceId, { capture: false })).captured } : { captured: 0 };
    },
  });
}
