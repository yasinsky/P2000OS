import { buildScanRecommendations, type ScanRecommendation } from "./adaptive-cadence";
import type { PublishingRow } from "./company-cadence";
import { getCiRepository } from "./repository";

/** Reads sources and their publishing dates and reports the interval each would get. Writes nothing. */
export async function loadScanRecommendations(now = new Date()): Promise<ScanRecommendation[]> {
  const repository = getCiRepository();
  const sources = (await repository.listSources()).filter((source) => source.enabled);
  const rows = new Map<string, PublishingRow[]>();
  await Promise.all([...new Set(sources.map((source) => source.companyId))].map(async (companyId) => {
    rows.set(companyId, await repository.listPublishingRows(companyId).catch(() => []));
  }));
  return buildScanRecommendations(sources.map((source) => ({
    id: source.id, companyId: source.companyId, companyName: source.companyName ?? "", label: source.label,
    canonicalUrl: source.canonicalUrl, cadenceHours: source.cadenceHours, enabled: Boolean(source.enabled),
  })), rows, now);
}
