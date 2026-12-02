import type { CardWorkstream } from "../../../components/rail/discovery-workstream-card";
import { ASSET_TYPE_LABELS, type AssetType } from "./gated-downloads";
import { DISCOVERY_LANE_LABELS, DISCOVERY_STATE_LABELS } from "./lifecycle";
import type { D1DiscoveryRepository } from "./repository";
import { getCiRepository } from "../repository";
import { getDiscoveryRepository } from "./server";

/**
 * The workstream cards as a person decides on them: what was found, the survey of a downloads search, why a lane is out of
 * date. One loader for every place that shows them (the discovery page, and Coverage), so a card says the same thing
 * wherever it is shown. Null when the tables do not exist yet.
 */
export async function loadDiscoveryCards(options: { companyId?: string; repository?: D1DiscoveryRepository } = {}): Promise<CardWorkstream[] | null> {
  const repository = options.repository ?? getDiscoveryRepository();
  if (!(await repository.ready())) return null;
  const all = await repository.list({ companyId: options.companyId });
  const staleReasons = new Map<string, string>();
  for (const item of all.filter((entry) => entry.state === "stale")) {
    const reason = (await repository.latestDetail(item.id, "mark_stale"))?.reason;
    staleReasons.set(item.id, typeof reason === "string" ? reason : "It has been waiting too long.");
  }
  const surveys = new Map<string, CardWorkstream["survey"]>();
  for (const item of all.filter((entry) => entry.lane === "gated_downloads" && entry.state === "awaiting_confirm")) {
    const survey = (await repository.latestDetail(item.id, "propose"))?.survey as (Record<string, unknown> & { byType?: Record<string, number> }) | undefined;
    if (!survey) continue;
    surveys.set(item.id, {
      gated: Number(survey.gated) || 0, unclear: Number(survey.unclear) || 0, open: Number(survey.open) || 0,
      byTypeLabels: Object.entries(survey.byType ?? {}).sort((a, b) => b[1] - a[1]).map(([type, count]) => `${count} ${(ASSET_TYPE_LABELS[type as AssetType] ?? type).toLowerCase()}`).join(", "),
      pagesRead: Number(survey.pagesRead) || 0, capped: survey.capped === true,
    });
  }
  // Whether a company's name is already marked as shared, so a card does not suggest it again.
  const shared = new Set((await getCiRepository().listCompanies().catch(() => [])).filter((company) => company.nameShared).map((company) => company.id));
  return all.map((item) => ({
    nameShared: shared.has(item.companyId),
    id: item.id, companyId: item.companyId, companyName: item.companyName ?? "Company", lane: item.lane,
    laneLabel: DISCOVERY_LANE_LABELS[item.lane], state: item.state, stateLabel: DISCOVERY_STATE_LABELS[item.state],
    candidates: (item.proposal as CardWorkstream["candidates"]).map((candidate) => ({ ...candidate, assetTypeLabel: candidate.assetType ? ASSET_TYPE_LABELS[candidate.assetType as AssetType] ?? candidate.assetType : undefined })),
    chosen: item.chosen as CardWorkstream["candidates"], dismissedReason: item.dismissedReason,
    survey: surveys.get(item.id) ?? null,
    staleReason: staleReasons.get(item.id) ?? null,
    monitoredUrl: (item.chosen[0] as { url?: string } | undefined)?.url ?? null,
  }));
}
