import type { Metadata } from "next";
import Link from "next/link";
import { CostLabIssueResolution } from "../../components/cost-lab-issue-resolution";
import { Badge, MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabIssueOverview, getShellStatus } from "../../lib/cost-lab-data";
import { relativeTime } from "../../lib/cost-lab-metrics";
import { resolveCostPeriodSelection } from "../../lib/cost-periods";
import { measureOperation } from "../../lib/monitoring";

export const metadata: Metadata = { title: "Issues" };
export const revalidate = 30;

const toneBySeverity = { critical: "danger", high: "danger", medium: "warning", low: "neutral" } as const;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function IssuesPage({ searchParams }: { searchParams: SearchParams }) {
  const now = new Date();
  const selection = resolveCostPeriodSelection(await searchParams, now);
  const [{ issues, summary, exchangeRate }, shell] = await measureOperation("page", "/issues", () =>
    Promise.all([getCostLabIssueOverview(selection.current, now), getShellStatus()]));
  const open = issues.filter((issue) => issue.status === "open");
  const high = open.filter((issue) => issue.severity === "high" || issue.severity === "critical");
  const cutoff = now.getTime() - 86_400_000;
  const staleExchange = exchangeRate ? new Date(exchangeRate.importedAt).getTime() < cutoff : false;
  const staleSources = summary.staleRates + (staleExchange ? 1 : 0);
  return <div className="page-stack"><PageHeader eyebrow="Failures should explain themselves" title="Issues & diagnostics" description={`Usage and issue diagnostics for ${selection.current.label}; infrastructure health remains current.`} /><div className="metrics-grid"><MetricCard label="Open issues" value={String(open.length)} delta={<Badge tone={high.length ? "danger" : "positive"}>{high.length} high priority</Badge>} explanation="Issue records detected in the selected period whose current status is open." /><MetricCard label="Failed requests" value={String(summary.recentFailed)} delta={<span>{summary.recentEvents ? `${(summary.recentFailed / summary.recentEvents * 100).toFixed(1)}% failure rate` : "No requests in period"}</span>} explanation="Failed usage events timestamped inside the selected reporting period." /><MetricCard label="Unresolved costs" value={String(summary.unresolved)} delta={<span>{summary.unresolved ? `${summary.unresolvedModels} models` : "All events resolved"}</span>} explanation="Events in the selected period with no matching active historical rate." /><MetricCard label="Stale sources" value={String(staleSources)} delta={<span>{summary.staleRates} rates · {staleExchange ? "exchange stale" : exchangeRate ? "exchange current" : "exchange not configured"}</span>} explanation="Current active rates or the exchange source older than seven days; this operational health does not change with the reporting period." /></div><Section title="Data pipeline" description={`Current health · checked ${now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`} action={<a href="/api/health" className="text-link">View JSON →</a>}><div className="health-grid"><Health name="Database connection" status={shell.connected ? "Operational" : "Unavailable"} detail={shell.connected ? `${shell.latencyMs} ms` : "Connection failed"} warning={!shell.connected} /><Health name="Latest success in period" status={summary.latestSuccess ? "Recorded" : "No data"} detail={summary.latestSuccess ? relativeTime(summary.latestSuccess, now) : "No successful event in period"} warning={!summary.latestSuccess} /><Health name="Exchange conversion" status={exchangeRate ? "Configured" : "Not configured"} detail={exchangeRate ? `${exchangeRate.rate} SEK/USD · ${relativeTime(exchangeRate.importedAt, now)}` : "USD totals remain available"} warning={!exchangeRate} /><Health name="Provider rate imports" status={summary.manualRates ? "Manual" : "Verified sources"} detail={summary.manualRates ? `${summary.manualRates} active manual ${summary.manualRates === 1 ? "rate" : "rates"}` : "No active manual rates"} warning={summary.manualRates > 0} /></div></Section><Section title="Diagnostic queue" description={`${issues.length} issue${issues.length === 1 ? "" : "s"} detected in ${selection.current.label}.`}><div className="issue-list">{issues.length ? issues.map((issue) => {
    const occurrenceCount = issue.occurrenceCount ?? 1;
    const linkedEvents = issue.linkedEvents ?? [];
    return <article key={issue.id} className="issue-card"><div className={`issue-severity ${issue.severity}`}><span>!</span></div><div className="issue-body"><div className="issue-title"><div><Badge tone={toneBySeverity[issue.severity]}>{issue.severity}</Badge><Badge tone="neutral">{issue.type}</Badge><Badge tone={issue.status === "open" ? "warning" : "info"}>{issue.status}</Badge></div><time>{new Date(issue.detectedAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</time></div><h3>{issue.title}</h3><p>{issue.description}</p><p className="issue-occurrence">Occurred {occurrenceCount} {occurrenceCount === 1 ? "time" : "times"}, most recently {relativeTime(issue.detectedAt, now)}.</p><dl><div><dt>Provider</dt><dd>{issue.provider}</dd></div><div><dt>Workflow</dt><dd>{issue.workflow}</dd></div><div><dt>Affected events</dt><dd>{linkedEvents.length ? <span className="issue-event-links">{linkedEvents.map((event) => <Link key={event.id} href={`/usage/${event.id}`}>{event.model} · {new Date(event.timestamp).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} →</Link>)}</span> : issue.eventId ? <Link href={`/usage/${issue.eventId}`}>{issue.eventId} →</Link> : "Not event-specific"}</dd></div></dl><div className="suggested-action"><strong>Suggested action</strong><p>{issue.suggestedAction}</p></div><CostLabIssueResolution issue={issue} /><details className="raw-details"><summary>Technical details</summary><pre>{issue.technicalDetails}</pre></details></div></article>;
  }) : <div className="empty-state"><strong>No diagnostic issues in this period</strong><p>Choose another reporting period to browse historical issues.</p></div>}</div></Section></div>;
}

function Health({ name, status, detail, warning = false }: { name: string; status: string; detail: string; warning?: boolean }) {
  return <div className="health-item"><span className={warning ? "health-dot warning" : "health-dot"} /><div><strong>{name}</strong><small>{detail}</small></div><Badge tone={warning ? "warning" : "positive"}>{status}</Badge></div>;
}
