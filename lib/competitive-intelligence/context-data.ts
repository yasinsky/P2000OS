import { deriveCampaignHooks, normaliseAxes, type Axes, type CampaignHook, type Placement, type ThinkingPoint } from "../context-manual";
import { buildMatrix, type Matrix, type TimelineItem } from "../context-view";
import { filterByScope } from "../dataset-view";
import { parseScope, scopeIds, scopedCompanyIds, scopeLabel, toScopeCompany, type ScopeCompany } from "../scope";
import type { ResultPage } from "../result-page";
import { getCiRepository } from "./repository";
import { isBriefNotReady } from "./stakeholder-brief";
import { CI_EVIDENCE_LIBRARY_TAXONOMY, type CiBrief, type CiInsight } from "./types";

export type ContextData = {
  scopeLabel: string;
  scopeCompanies: ScopeCompany[];
  insights: CiInsight[];
  insightPage: ResultPage<CiInsight>;
  evidencePage: ResultPage<TimelineItem>;
  matrix: Matrix;
  timeline: TimelineItem[];
  briefs: CiBrief[];
  /** The user's own positioning map: placements for companies still present, and axis labels. */
  placements: Placement[];
  axes: Axes;
  thinkingPoints: ThinkingPoint[];
  hooks: CampaignHook[];
};

/**
 * Everything the Context view and the dossier export show, for one scope.
 * Read-only and deterministic: counts and dates come straight from stored records.
 */
export async function loadContextData(options: { scope?: string; query?: string; showArchived?: boolean; insightOffset?: number; evidenceOffset?: number }): Promise<ContextData> {
  const repository = getCiRepository();
  const scope = parseScope(options.scope);
  const [companies, portfolio, briefs] = await Promise.all([
    repository.listCompanies({ includeArchived: options.showArchived }),
    repository.listCompanyPortfolio({ category: "competitor", includeArchived: false }),
    repository.listBriefs(undefined, { includeArchived: options.showArchived }),
  ]);
  const scopeCompanies: ScopeCompany[] = companies.map(toScopeCompany);
  const companyIds = scopedCompanyIds(options.scope, scopeCompanies);
  const [insightPage, evidencePage] = await Promise.all([
    repository.listInsightsPage({ companyIds, query: options.query, limit: 100, offset: options.insightOffset, includeArchived: options.showArchived }),
    repository.listEvidencePage({ companyIds, limit: 100, offset: options.evidenceOffset, includeArchived: options.showArchived }),
  ]);
  // The manual parts are optional: before migration 0026 is applied the view still renders without them.
  const [placements, axes, thinkingPoints] = await Promise.all([
    repository.listPlacements().catch(() => []),
    repository.getPositioningAxes().catch(() => null),
    repository.listThinkingPoints().catch(() => []),
  ]);
  const inScope = new Set(scopeIds(scope, scopeCompanies));
  const matrix = buildMatrix(
    portfolio.map((company) => ({ id: company.id, name: company.name, isSelf: company.isSelf, evidenceCategoryCounts: company.evidenceCategoryCounts })),
    CI_EVIDENCE_LIBRARY_TAXONOMY,
    (id) => inScope.has(id),
  );
  const scopedInsights = insightPage.items;
  const timeline = evidencePage.items.map((item) => ({
    id: item.id, companyId: item.companyId, companyName: item.companyName,
    title: item.title, date: item.publishedAt ?? item.retrievedAt, categories: item.categories,
  }));
  const known = new Set(companies.map((company) => company.id));
  return {
    placements: placements.filter((placement) => known.has(placement.companyId)),
    axes: normaliseAxes(axes ?? {}),
    thinkingPoints,
    hooks: deriveCampaignHooks(scopedInsights),
    scopeLabel: scopeLabel(scope, scopeCompanies),
    scopeCompanies,
    insights: scopedInsights,
    insightPage,
    evidencePage: { ...evidencePage, items: timeline },
    matrix,
    timeline,
    briefs: filterByScope(briefs, (item) => item.companyId, options.scope, scopeCompanies).filter((brief) => !isBriefNotReady(brief)),
  };
}
