import type { Metadata } from "next";
import Link from "next/link";
import { ApiActionButton } from "../../components/competitive-intelligence-actions";
import { EvidenceCard, InsightCard, formatCiDate } from "../../components/competitive-intelligence-ui";
import { Badge, MetricCard, PageHeader, Section } from "../../components/ui";
import { getCiRepository } from "../../lib/competitive-intelligence/repository";
import { measureOperation } from "../../lib/monitoring";

export const metadata: Metadata = {
  title: "Market Signals",
  description: "Evidence-backed competitor monitoring, analysis, and briefs.",
};
export const revalidate = 30;

export default async function CompetitiveIntelligencePage() {
  const dashboard = await measureOperation(
    "page",
    "/competitive-intelligence",
    () => getCiRepository().getDashboard(),
  );
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="PMM OS · Market Signals"
        title="Know what changed—and why it matters"
        description="Capture public competitor evidence, preserve every version, and turn meaningful signals into explainable product marketing action."
        actions={
          <>
            <Link className="text-link" href="/competitive-intelligence/release-notes">Release notes →</Link>
            <Link className="button secondary" href="/competitive-intelligence/evidence#capture">Add evidence</Link>
            <Link className="button primary" href="/competitive-intelligence/companies">Add company</Link>
          </>
        }
      />
      {dashboard.sourceIssues || dashboard.scanIssues || dashboard.unresolvedAnalyses ? (
        <div className="alert-banner warning">
          <span className="alert-icon">!</span>
          <div>
            <strong className="ci-alert-counts">
              <Link href="/competitive-intelligence/issues?category=source">{dashboard.sourceIssues} source/access</Link>
              <Link href="/competitive-intelligence/issues?category=scan">{dashboard.scanIssues} scan/persistence</Link>
              <Link href="/competitive-intelligence/issues?category=analysis">{dashboard.unresolvedAnalyses} unresolved AI</Link>
            </strong>
            <p>Evidence remains available even when capture or AI analysis needs attention.</p>
          </div>
          <Link
            className="alert-action"
            href={dashboard.sourceIssues
              ? "/competitive-intelligence/issues?category=source"
              : dashboard.scanIssues
                ? "/competitive-intelligence/issues?category=scan"
              : "/competitive-intelligence/issues?category=analysis"}
          >
            Open highest-priority queue →
          </Link>
        </div>
      ) : null}
      <div className="metrics-grid">
        <MetricCard label="Active companies" value={`${dashboard.activeCompanies} / 10`} delta={<span>{dashboard.activeSources} monitored sources</span>} explanation="Active companies in the MVP portfolio and their enabled public sources." />
        <MetricCard label="Evidence library" value={String(dashboard.evidenceCount)} delta={<span>{dashboard.recentEvidenceCount} captured in the last 7 days</span>} explanation="Immutable evidence versions. Unchanged checks do not create duplicate evidence." />
        <MetricCard label="Active insights" value={String(dashboard.activeInsights)} delta={<Link href="/competitive-intelligence/issues?category=analysis">{dashboard.unresolvedAnalyses} analysis tasks unresolved</Link>} explanation="Evidence-backed insights that passed structured validation and deterministic ranking." />
        <MetricCard
          label="Source freshness"
          value={dashboard.activeSources === 0 ? "No sources yet" : dashboard.latestCheck ? formatCiDate(dashboard.latestCheck.checkedAt) : "Not checked"}
          delta={dashboard.activeSources === 0
            ? <Link className="text-link" href="/competitive-intelligence/sources">Add a source →</Link>
            : <Badge tone={dashboard.latestCheck?.status === "captured" || dashboard.latestCheck?.status === "unchanged" ? "positive" : "neutral"}>{dashboard.latestCheck?.status ?? "No checks"}</Badge>}
          explanation="Most recent source-check result. Monitoring is on-demand until a scheduler invokes the internal due-scan endpoint."
        />
      </div>
      <div className="ci-overview-grid">
        <Section
          title="Priority intelligence"
          description="Ranked by importance, relevance, confidence, evidence, novelty, recency, and feedback"
          action={<Link className="text-link" href="/competitive-intelligence/insights">All insights →</Link>}
          className="span-2"
        >
          <div className="ci-insight-list">
            {dashboard.insights.length
              ? dashboard.insights.map((insight) => <InsightCard key={insight.id} insight={insight} />)
              : <div className="empty-state"><strong>No ranked insights yet</strong><p>Capture evidence, then run evidence analysis. Unconfigured AI is shown as unresolved rather than filled with sample content.</p></div>}
          </div>
        </Section>
        <Section title="Signal mix" description="Controlled taxonomy across active evidence classifications">
          {dashboard.categories.length ? (
            <div className="ci-category-bars">
              {dashboard.categories.map((category) => (
                <div key={category.label}>
                  <span>{category.label}</span>
                  <strong>{category.count}</strong>
                </div>
              ))}
            </div>
          ) : <div className="empty-state"><strong>No classified evidence</strong><p>Categories appear after deterministic processing.</p></div>}
        </Section>
      </div>
      <Section
        title="Latest evidence"
        description="Immutable originals with retrieval and processing history"
        action={<Link className="text-link" href="/competitive-intelligence/evidence">Open library →</Link>}
      >
        <div className="ci-card-grid">
          {dashboard.recentEvidence.length
            ? dashboard.recentEvidence.map((evidence) => <EvidenceCard key={evidence.id} evidence={evidence} />)
            : <div className="empty-state ci-empty-wide"><strong>The evidence library is empty</strong><p>Add a company and public source, or submit plain text with provenance.</p></div>}
        </div>
      </Section>
      {dashboard.activeSources ? (
        <div className="ci-command-strip">
          <div><strong>Monitoring is ready on demand</strong><span>Scan due sources through the protected internal endpoint or capture individual sources from their company page.</span></div>
          <ApiActionButton endpoint="/api/v1/competitive-intelligence/scans/due/manual" pendingLabel="Scanning…" success="Due-source scan completed.">Scan due sources</ApiActionButton>
        </div>
      ) : null}
    </div>
  );
}
