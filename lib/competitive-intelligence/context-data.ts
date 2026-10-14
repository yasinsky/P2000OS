import { buildMatrix, type Matrix, type TimelineItem } from "../context-view";
import { filterByScope } from "../dataset-view";
import { parseScope, scopeIds, scopeLabel, type ScopeCompany } from "../scope";
import { getCiRepository } from "./repository";
import { isBriefNotReady } from "./stakeholder-brief";
import { CI_EVIDENCE_LIBRARY_TAXONOMY, type CiBrief, type CiInsight } from "./types";

export type ContextData = {
  scopeLabel: string;
  scopeCompanies: ScopeCompany[];
  insights: CiInsight[];
  matrix: Matrix;
  timeline: TimelineItem[];
  briefs: CiBrief[];
};

/**
 * Everything the Context view and the dossier export show, for one scope.
 * Read-only and deterministic: counts and dates come straight from stored records.
 */
export async function loadContextData(options: { scope?: string; query?: string; showArchived?: boolean }): Promise<ContextData> {
  const repository = getCiRepository();
  const scope = parseScope(options.scope);
  const [companies, portfolio, insights, evidence, briefs] = await Promise.all([
    repository.listCompanies({ includeArchived: options.showArchived }),
    repository.listCompanyPortfolio({ category: "competitor", includeArchived: false }),
    repository.listInsights({ query: options.query, limit: 100, includeArchived: options.showArchived }),
    repository.listEvidence({ limit: 100, includeArchived: options.showArchived }),
    repository.listBriefs(undefined, { includeArchived: options.showArchived }),
  ]);
  const scopeCompanies: ScopeCompany[] = companies.map((company) => ({ id: company.id, name: company.name, self: company.isSelf }));
  const inScope = new Set(scopeIds(scope, scopeCompanies));
  const matrix = buildMatrix(
    portfolio.map((company) => ({ id: company.id, name: company.name, isSelf: company.isSelf, evidenceCategoryCounts: company.evidenceCategoryCounts })),
    CI_EVIDENCE_LIBRARY_TAXONOMY,
    (id) => inScope.has(id),
  );
  return {
    scopeLabel: scopeLabel(scope, scopeCompanies),
    scopeCompanies,
    insights: filterByScope(insights, (item) => item.companyId, options.scope, scopeCompanies),
    matrix,
    timeline: filterByScope(evidence, (item) => item.companyId, options.scope, scopeCompanies).map((item) => ({
      id: item.id,
      companyId: item.companyId,
      companyName: item.companyName,
      title: item.title,
      date: item.publishedAt ?? item.retrievedAt,
      categories: item.categories,
    })),
    briefs: filterByScope(briefs, (item) => item.companyId, options.scope, scopeCompanies).filter((brief) => !isBriefNotReady(brief)),
  };
}
