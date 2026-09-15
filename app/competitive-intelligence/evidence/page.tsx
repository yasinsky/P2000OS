import type { Metadata } from "next";
import { AddEvidenceForm } from "../../../components/competitive-intelligence-actions";
import { EvidenceCard } from "../../../components/competitive-intelligence-ui";
import { PageHeader, Section } from "../../../components/ui";
import { CI_EVIDENCE_LIBRARY_TAXONOMY } from "../../../lib/competitive-intelligence/types";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Evidence · Market Signals" };
export const revalidate = 30;

export default async function EvidencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q : undefined;
  const category = typeof params.category === "string" ? params.category : undefined;
  const companyId = typeof params.company === "string" ? params.company : undefined;
  const showArchived = params.showArchived === "1";
  const repository = getCiRepository();
  const [evidence, companies] = await Promise.all([
    repository.listEvidence({ query, category, companyId, limit: 100, includeArchived: showArchived }),
    repository.listCompanies({ includeArchived: showArchived }),
  ]);
  const evidenceGroups = [...evidence.reduce((groups, item) => {
    const group = groups.get(item.companyId) ?? {
      companyId: item.companyId,
      companyName: item.companyName,
      companyStatus: item.companyStatus,
      evidence: [],
    };
    group.evidence.push(item);
    groups.set(item.companyId, group);
    return groups;
  }, new Map<string, {
    companyId: string;
    companyName: string;
    companyStatus?: "active" | "archived";
    evidence: typeof evidence;
  }>()).values()].sort((left, right) =>
    left.companyName.localeCompare(right.companyName)
  );
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Market Signals · Evidence Library"
        title="Original evidence, permanently traceable"
        description="Every captured version keeps its original, normalized derivative, hashes, retrieval history, processing status, and relationships."
      />
      <Section title="Search and filter" description={`${evidence.length} matching evidence version${evidence.length === 1 ? "" : "s"}`}>
        <form className="ci-filter-form" method="get">
          <label className="search-field"><span aria-hidden="true">⌕</span><input name="q" defaultValue={query} placeholder="Search titles and normalized text" /></label>
          <select name="company" defaultValue={companyId ?? ""} aria-label="Filter by company">
            <option value="">All companies</option>
            {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
          </select>
          <select name="category" defaultValue={category ?? ""} aria-label="Filter by category">
            <option value="">All categories</option>
            {CI_EVIDENCE_LIBRARY_TAXONOMY.map(([slug, label]) => <option key={slug} value={slug}>{label}</option>)}
          </select>
          <label className="ci-show-archived"><input type="checkbox" name="showArchived" value="1" defaultChecked={showArchived} />Show archived</label>
          <button type="submit" className="button secondary">Apply</button>
        </form>
      </Section>
      <Section title="Evidence repository">
        {evidenceGroups.length ? (
          <div className="ci-evidence-company-groups">
            {evidenceGroups.map((group) => (
              <section className="ci-evidence-company-group" key={group.companyId}>
                <header>
                  <div>
                    <strong>{group.companyName}</strong>
                    {group.companyStatus === "archived" ? <span>Archived · read-only</span> : null}
                  </div>
                  <span>{group.evidence.length} version{group.evidence.length === 1 ? "" : "s"}</span>
                </header>
                <div className="ci-card-grid">
                  {group.evidence.map((item) => <EvidenceCard key={item.id} evidence={item} />)}
                </div>
              </section>
            ))}
          </div>
        ) : <div className="empty-state ci-empty-wide"><strong>No evidence matches</strong><p>Adjust filters or capture the first evidence item below.</p></div>}
      </Section>
      <Section title="Submit plain-text evidence" description="For public content you already have permission to use." className="ci-capture-panel">
        <div id="capture"><AddEvidenceForm companies={companies} /></div>
      </Section>
    </div>
  );
}
