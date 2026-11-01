import type { StoredSignal } from "./signals-repository";
import { deriveCampaignHooks, normaliseAxes, positioningMapKey, type Axes, type CampaignHook, type Placement, type ThinkingPoint } from "../context-manual";
import { logFailure } from "../monitoring";
import { buildMatrix, type Matrix } from "../context-view";
import { parseScope, scopeIds, knowledgeCompanyIds, toScopeCompany, type ScopeCompany } from "../scope";
import type { ResultPage } from "../result-page";
import { getCiRepository } from "./repository";
import { CI_EVIDENCE_LIBRARY_TAXONOMY, type CiBrief, type CiInsight } from "./types";

export type ContextData = {
  scopeCompanies: ScopeCompany[];
  insights: CiInsight[];
  signals: StoredSignal[];
  insightPage: ResultPage<CiInsight>;
  matrix: Matrix;
  briefs: CiBrief[];
  /** The user's own positioning map: placements for companies still present, and axis labels. */
  placements: Placement[];
  axes: Axes;
  mapKey: string;
  mapAvailable: boolean;
  rubricAxes: boolean;
  thinkingPoints: ThinkingPoint[];
  hooks: CampaignHook[];
};

/**
 * Data for the Context overview and dossier/briefing lists, for one scope.
 * Read-only and deterministic: counts and dates come straight from stored records.
 */
export async function loadContextData(options: { scope?: string; query?: string; showArchived?: boolean; insightOffset?: number; marketContext?: boolean }): Promise<ContextData> {
  const repository = getCiRepository();
  const scope = parseScope(options.scope);
  const [companies, portfolio, briefs] = await Promise.all([
    repository.listCompanies({ includeArchived: options.showArchived }),
    repository.listCompanyPortfolio({ category: "competitor", includeArchived: false }),
    repository.listBriefs(undefined, { includeArchived: options.showArchived }),
  ]);
  const scopeCompanies: ScopeCompany[] = companies.map(toScopeCompany);
  const companyIds = knowledgeCompanyIds(options.scope, scopeCompanies, options.marketContext !== false);
  const insightPage = await repository.listInsightsPage({ companyIds, query: options.query, limit: 100, offset: options.insightOffset, includeArchived: options.showArchived });
  // The manual parts are optional: before migration 0026 is applied the view still renders without them.
  const [map, thinkingPoints] = await Promise.all([
    (async () => {
      const axes = await repository.getPositioningAxes();
      const placements = await repository.listPlacements();
      const confirmed = await repository.getPositioningAxes();
      if (axes?.mapKey !== confirmed?.mapKey) throw new Error("Positioning axes changed while loading. Reload to inspect the current map.");
      return { axes, placements };
    })().catch((error) => { logFailure("page", "context.map", error); return null; }),
    repository.listThinkingPoints().catch(() => []),
  ]);
  const inScope = new Set(scopeIds(scope, scopeCompanies));
  const matrix = buildMatrix(
    portfolio.map((company) => ({ id: company.id, name: company.name, isSelf: company.isSelf, evidenceCategoryCounts: company.evidenceCategoryCounts })),
    CI_EVIDENCE_LIBRARY_TAXONOMY,
    (id) => inScope.has(id),
  );
  const scopedInsights = insightPage.items;
  const known = new Set(companies.map((company) => company.id));
  return {
    placements: (map?.placements ?? []).filter((placement) => known.has(placement.companyId)),
    axes: normaliseAxes(map?.axes ?? {}),
    mapKey: map?.axes?.mapKey ?? positioningMapKey(normaliseAxes(map?.axes ?? {})),
    mapAvailable: map !== null,
    rubricAxes: Boolean(map?.axes?.xSlug && map.axes.ySlug),
    thinkingPoints,
    hooks: deriveCampaignHooks(scopedInsights),
    scopeCompanies,
    insights: scopedInsights,
    signals: await (repository.signals?.listSignals({ companyIds, limit: 12 }).catch(() => []) ?? []),
    insightPage,
    matrix,
    briefs: briefs.filter((brief) => companyIds.includes(brief.companyId)),
  };
}
