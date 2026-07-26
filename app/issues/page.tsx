import type { Metadata } from "next";
import Link from "next/link";
import { Badge, MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabSnapshot, getShellStatus } from "../../lib/cost-lab-data";
import { ageInDays, relativeTime } from "../../lib/cost-lab-metrics";

export const metadata: Metadata = { title: "Issues" };
export const dynamic = "force-dynamic";

const toneBySeverity = { critical: "danger", high: "danger", medium: "warning", low: "neutral" } as const;

export default async function IssuesPage() {
  const now = new Date();
  const [{ events, issues, rates, exchangeRate }, shell] = await Promise.all([getCostLabSnapshot(now), getShellStatus()]);
  const open = issues.filter((issue) => issue.status === "open");
  const high = open.filter((issue) => issue.severity === "high" || issue.severity === "critical");
  const cutoff = now.getTime() - 86_400_000;
  const recent = events.filter((event) => new Date(event.timestamp).getTime() >= cutoff);
  const recentFailed = recent.filter((event) => event.status === "failed");
  const unresolved = events.filter((event) => event.calculationStatus === "unresolved");
  const staleRates = rates.filter((rate) => rate.status === "active" && ageInDays(rate.lastVerifiedAt, now) > 7);
  const staleExchange = exchangeRate ? new Date(exchangeRate.importedAt).getTime() < cutoff : false;
  const staleSources = staleRates.length + (staleExchange ? 1 : 0);
  const latestSuccess = events.find((event) => event.status === "success");
  const manualRates = rates.filter((rate) => rate.sourceType === "manual" && rate.status === "active").length;
  return <div className="page-stack"><PageHeader eyebrow="Failures should explain themselves" title="Issues & diagnostics" description="Metrics and diagnostics below are derived from stored events, rates, and issue records." /><div className="metrics-grid"><MetricCard label="Open issues" value={String(open.length)} delta={<Badge tone={high.length ? "danger" : "positive"}>{high.length} high priority</Badge>} explanation="Issue records whose status is open." /><MetricCard label="Failed requests · 24h" value={String(recentFailed.length)} delta={<span>{recent.length ? `${(recentFailed.length / recent.length * 100).toFixed(1)}% failure rate` : "No recent requests"}</span>} explanation="Failed events timestamped within the previous 24 hours." /><MetricCard label="Unresolved costs" value={String(unresolved.length)} delta={<span>{unresolved.length ? `${new Set(unresolved.map((event) => event.model)).size} models` : "All events resolved"}</span>} explanation="Stored events with no matching active historical rate." /><MetricCard label="Stale sources" value={String(staleSources)} delta={<span>{staleRates.length} rates · {staleExchange ? "exchange stale" : exchangeRate ? "exchange current" : "exchange not configured"}</span>} explanation="Active rates or exchange sources older than seven days." /></div><Section title="Data pipeline" description={`Checked ${now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`} action={<a href="/api/health" className="text-link">View JSON →</a>}><div className="health-grid"><Health name="Database connection" status={shell.connected ? "Operational" : "Unavailable"} detail={shell.connected ? `${shell.latencyMs} ms` : "Connection failed"} warning={!shell.connected} /><Health name="Latest successful ingestion" status={latestSuccess ? "Recorded" : "No data"} detail={latestSuccess ? relativeTime(latestSuccess.receivedAt, now) : "No successful event stored"} warning={!latestSuccess} /><Health name="Exchange conversion" status={exchangeRate ? "Configured" : "Not configured"} detail={exchangeRate ? `${exchangeRate.rate} SEK/USD · ${relativeTime(exchangeRate.importedAt, now)}` : "USD totals remain available"} warning={!exchangeRate} /><Health name="Provider rate imports" status={manualRates ? "Manual" : "Verified sources"} detail={manualRates ? `${manualRates} active manual ${manualRates === 1 ? "rate" : "rates"}` : "No active manual rates"} warning={manualRates > 0} /></div></Section><Section title="Diagnostic queue" description={`${issues.length} stored ${issues.length === 1 ? "issue" : "issues"}.`}><div className="issue-list">{issues.length ? issues.map((issue) => <article key={issue.id} className="issue-card"><div className={`issue-severity ${issue.severity}`}><span>!</span></div><div className="issue-body"><div className="issue-title"><div><Badge tone={toneBySeverity[issue.severity]}>{issue.severity}</Badge><Badge tone="neutral">{issue.type}</Badge><Badge tone={issue.status === "open" ? "warning" : "info"}>{issue.status}</Badge></div><time>{new Date(issue.detectedAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</time></div><h3>{issue.title}</h3><p>{issue.description}</p><dl><div><dt>Provider</dt><dd>{issue.provider}</dd></div><div><dt>Workflow</dt><dd>{issue.workflow}</dd></div><div><dt>Affected event</dt><dd>{issue.eventId ? <Link href={`/usage/${issue.eventId}`}>{issue.eventId} →</Link> : "Not event-specific"}</dd></div></dl><div className="suggested-action"><strong>Suggested action</strong><p>{issue.suggestedAction}</p></div><details className="raw-details"><summary>Technical details</summary><pre>{issue.technicalDetails}</pre></details></div></article>) : <div className="empty-state"><strong>No diagnostic issues</strong><p>New ingestion and data-quality issues will appear here.</p></div>}</div></Section></div>;
}

function Health({ name, status, detail, warning = false }: { name: string; status: string; detail: string; warning?: boolean }) {
  return <div className="health-item"><span className={warning ? "health-dot warning" : "health-dot"} /><div><strong>{name}</strong><small>{detail}</small></div><Badge tone={warning ? "warning" : "positive"}>{status}</Badge></div>;
}
