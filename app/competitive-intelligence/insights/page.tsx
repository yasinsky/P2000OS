import type { Metadata } from "next";
import { InsightCard } from "../../../components/competitive-intelligence-ui";
import { PageHeader, Section } from "../../../components/ui";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";

export const metadata: Metadata = { title: "Insights · Competitive Intelligence" };
export const revalidate = 30;

export default async function InsightsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q : undefined;
  const companyId = typeof params.company === "string" ? params.company : undefined;
  const showArchived = params.showArchived === "1";
  const repository = getCiRepository();
  const [insights, companies] = await Promise.all([
    repository.listInsights({ query, companyId, limit: 100, includeArchived: showArchived }),
    repository.listCompanies({ includeArchived: showArchived }),
  ]);
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Competitive Intelligence · Insights"
        title="Signals ranked for product marketing"
        description="Every insight passed structured evidence-reference validation. The final score is deterministic and fully visible."
      />
      <Section title="Search and filter" description={`${insights.length} active insight${insights.length === 1 ? "" : "s"}`}>
        <form className="ci-filter-form" method="get">
          <label className="search-field"><span aria-hidden="true">⌕</span><input name="q" defaultValue={query} placeholder="Search insight titles and summaries" /></label>
          <select name="company" defaultValue={companyId ?? ""}>
            <option value="">All companies</option>
            {companies.map((company) => <option value={company.id} key={company.id}>{company.name}</option>)}
          </select>
          <label className="ci-show-archived"><input type="checkbox" name="showArchived" value="1" defaultChecked={showArchived} />Show archived</label>
          <button type="submit" className="button secondary">Apply</button>
        </form>
      </Section>
      <Section title="Ranked intelligence" description="Transparent policy v1.0.0">
        <div className="ci-insight-list">
          {insights.length ? insights.map((insight) => <InsightCard insight={insight} key={insight.id} />) : <div className="empty-state"><strong>No active insights match</strong><p>Completed evidence analyses appear here only when they are grounded, unique, and above the relevance threshold.</p></div>}
        </div>
      </Section>
    </div>
  );
}
