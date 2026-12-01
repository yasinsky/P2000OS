import { getCiRepository } from "../repository";
import { coverageRows, coverageSummary, type CoverageRow } from "./maintenance";
import { getDiscoveryRepository } from "./server";

/** What the coverage panel shows: one row per active company with a website that is not a regulator. Null when the tables are not there yet. */
export async function loadDiscoveryCoverage(options: { companyIds?: readonly string[] } = {}): Promise<{ rows: CoverageRow[]; covered: number; total: number } | null> {
  const repository = getDiscoveryRepository();
  if (!(await repository.ready())) return null;
  const [companies, workstreams] = await Promise.all([getCiRepository().listCompanies(), repository.list({})]);
  const wanted = options.companyIds ? new Set(options.companyIds) : null;
  const active = companies.filter((company) => company.status === "active" && company.category !== "industry_governance" && (!wanted || wanted.has(company.id)));
  // Release notes found by the earlier scan count too: a company that already monitors them is covered, whatever discovery has done.
  const existing = new Map<string, { url: string; updatedAt: string }>();
  for (const company of active) {
    const source = (await getCiRepository().listSources(company.id)).find((item) => item.sourceType === "release_notes" && item.enabled && item.monitoringState === "monitor");
    if (source) existing.set(company.id, { url: source.url, updatedAt: source.updatedAt });
  }
  const rows = coverageRows(active.map((company) => ({ id: company.id, name: company.name, hasWebsite: Boolean(company.websiteUrl) })), workstreams, existing);
  return { rows, ...coverageSummary(rows) };
}
