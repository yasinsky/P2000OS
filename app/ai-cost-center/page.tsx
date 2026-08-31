import type { Metadata } from "next";
import Link from "next/link";
import { BarChart, BreakdownBars } from "../../components/charts";
import { Badge, FreshnessItem, MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabOverview } from "../../lib/cost-lab-data";
import {
  ageInDays,
  relativeTime,
} from "../../lib/cost-lab-metrics";
import { resolveCostPeriodSelection } from "../../lib/cost-periods";
import { measureOperation } from "../../lib/monitoring";

export const metadata: Metadata = {
  title: "AI Cost Lab",
  description: "Track AI and supporting tool usage, understand every cost, and spot issues before they grow.",
};
export const revalidate = 30;

function tokens(value: number) {
  return `${value.toLocaleString("en-US")} tokens`;
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AiCostLabPage({ searchParams }: { searchParams: SearchParams }) {
  const now = new Date();
  const selection = resolveCostPeriodSelection(await searchParams, now);
  const overview = await measureOperation("page", "/ai-cost-center", () => getCostLabOverview(selection.current, now));
  const { summary, issues, dailyTokens, providerTokens, workflowTokens, modelTokens,
    tokenMix, activity, rates, exchangeRate, telemetry } = overview;
  const period = selection.current;
  const { lastSuccess, lastFailure } = activity;
  const stalestRate = rates.stalest;
  const latestRateVerification = rates.latestVerification;

  return <div className="page-stack">
    <PageHeader eyebrow={`PMM OS · ${period.label}`} title="AI usage, with every token explained" description="Token totals follow the reporting period above. Firecrawl and Tavily report their non-token page, search, and credit units separately." actions={<><Link className="text-link" href="/ai-cost-center/release-notes">Release notes →</Link><Link className="button primary" href={`/usage?range=custom&start=${period.startInput}&end=${period.endInput}`}>Explore usage</Link></>} />
    {telemetry.total_router_attempts === 0 && telemetry.total_usage_events === 0 ? <div className="empty-state"><strong>No provider usage recorded yet</strong><p>The internal Cost Lab sink is ready. Billable AI and supporting tool operations will appear after their first completed provider call.</p></div> : null}
    {telemetry.unmapped_router_attempts > 0 ? <div className="alert-stack">
      <div className="alert-banner danger"><span className="alert-icon">!</span><div><strong>{telemetry.unmapped_router_attempts} durable router {telemetry.unmapped_router_attempts === 1 ? "attempt is" : "attempts are"} missing from Cost Lab</strong><p>Use the authenticated repair command <code>{telemetry.repair_endpoint}</code>. The ledger remains visibly degraded until every attempt is mapped or diagnosed.</p></div></div>
    </div> : null}
    {summary.unresolvedEvents || issues.open ? <div className="alert-stack">
      <Link href="/issues" className="alert-banner danger"><span className="alert-icon">!</span><div><strong>{summary.unresolvedEvents} usage {summary.unresolvedEvents === 1 ? "event needs" : "events need"} optional rate metadata and {issues.open} open {issues.open === 1 ? "issue" : "issues"}</strong><p>{issues.high ? `${issues.high} high-priority issue${issues.high === 1 ? "" : "s"} need attention.` : "Token totals remain available even when money is unresolved."}</p></div><span className="alert-action">Review issues →</span></Link>
    </div> : null}
    <div className="metrics-grid hero-metrics">
      <MetricCard label="Total tokens" value={summary.totalTokens.toLocaleString("en-US")} delta={<span>{summary.totalEvents} recorded events</span>} explanation="Uncached input, cached input, output, and reasoning tokens reported by AI providers in the selected period." />
      <MetricCard label="Uncached input" value={summary.input.toLocaleString("en-US")} delta={<span>Prompt and context tokens</span>} explanation="Input tokens that providers did not classify as cached input." />
      <MetricCard label="Cached input" value={summary.cachedInput.toLocaleString("en-US")} delta={<span>{summary.totalTokens ? `${(summary.cachedInput / summary.totalTokens * 100).toFixed(1)}% of all tokens` : "No tokens yet"}</span>} explanation="Provider-reported input tokens served from a prompt or context cache." />
      <MetricCard label="Generated tokens" value={(summary.output + summary.reasoning).toLocaleString("en-US")} delta={<span>{summary.output.toLocaleString("en-US")} output · {summary.reasoning.toLocaleString("en-US")} reasoning</span>} explanation="Visible output tokens plus provider-reported internal reasoning tokens." />
    </div>
    <div className="overview-grid">
      <Section title="Daily token consumption" description={period.label} action={<Badge tone="neutral">{tokens(summary.totalTokens)}</Badge>} className="span-2"><BarChart data={dailyTokens} highlightLast ariaLabel="Daily token consumption bar chart" formatValue={tokens} /><div className="chart-footer"><span>{period.startInput}</span><span>{period.endInput}</span></div></Section>
      <Section title="Token mix" description="Provider-reported token categories"><BreakdownBars data={tokenMix} valueFormatter={tokens} /></Section>
      <Section title="Tokens by provider" description={period.label}><BreakdownBars data={providerTokens} valueFormatter={tokens} /></Section>
      <Section title="Tokens by workflow" description={period.label}><BreakdownBars data={workflowTokens} valueFormatter={tokens} /></Section>
      <Section title="Tokens by model" description={period.label}><BreakdownBars data={modelTokens} valueFormatter={tokens} /></Section>
    </div>
    <div className="metrics-grid compact-metrics">
      <MetricCard label="Provider operations" value={summary.totalEvents.toLocaleString()} delta={<span>{summary.successfulEvents} successful</span>} explanation={`Every normalized AI or supporting-tool usage event timestamped in ${period.label}.`} />
      <MetricCard label="Failed requests" value={String(summary.failedEvents)} delta={<Badge tone={summary.failedEvents ? "danger" : "positive"}>{summary.totalEvents ? `${(summary.failedEvents / summary.totalEvents * 100).toFixed(1)}% fail rate` : "No requests"}</Badge>} explanation="Events whose normalized status is failed." />
      <MetricCard label="Provider credits" value={summary.creditCount.toLocaleString()} delta={<span>Firecrawl and Tavily</span>} explanation="Credit units reported by supporting web providers. Credits are not tokens and remain separate." />
      <MetricCard label="Web collection" value={`${summary.pageCount.toLocaleString()} pages`} delta={<span>{summary.searchCount.toLocaleString()} searches</span>} explanation="Normalized non-token page and search units reported by web collection providers." />
    </div>
    <div className="overview-grid lower-grid">
      <Section title="Data freshness" description="Latest connected source timestamps"><div className="freshness-grid"><FreshnessItem label="Last usage event" value={relativeTime(summary.latestReceivedAt, now)} /><FreshnessItem label="Exchange rate" value={exchangeRate ? relativeTime(exchangeRate.importedAt, now) : "Not configured"} stale={!exchangeRate} /><FreshnessItem label="Rate table" value={latestRateVerification ? relativeTime(latestRateVerification, now) : "No active rates"} stale={!rates.active} />{stalestRate ? <FreshnessItem label={`${stalestRate.name} rate`} value={`${ageInDays(stalestRate.lastVerifiedAt, now)}d since verification`} stale={ageInDays(stalestRate.lastVerifiedAt, now) > 7} /> : null}</div></Section>
      <Section title="Latest activity" description="Recorded successes, failures, and diagnostics" action={<Link href="/usage" className="text-link">All usage →</Link>}><div className="activity-list">{lastSuccess ? <Link href={`/usage/${lastSuccess.id}`}><span className="activity-icon success">✓</span><div><strong>Last successful usage event</strong><p>{lastSuccess.workflow} · {lastSuccess.model}</p></div><time>{relativeTime(lastSuccess.receivedAt, now)}</time></Link> : <div className="empty-state"><strong>No successful usage yet</strong></div>}{lastFailure ? <Link href={`/usage/${lastFailure.id}`}><span className="activity-icon danger">!</span><div><strong>Last failed event</strong><p>{lastFailure.errorMessage ?? `${lastFailure.workflow} failed`}</p></div><time>{relativeTime(lastFailure.receivedAt, now)}</time></Link> : null}<Link href="/issues"><span className="activity-icon warning">?</span><div><strong>{issues.open} open diagnostic {issues.open === 1 ? "issue" : "issues"}</strong><p>{issues.high} high priority</p></div><time>Now</time></Link></div></Section>
    </div>
    <div className="source-note"><span>i</span><p><strong>Tokens are the primary view for now.</strong> Monetary estimates remain available in <Link href={`/costs?range=custom&start=${period.startInput}&end=${period.endInput}`}>Costs</Link>, but missing rates do not prevent token, page, search, or credit usage from being counted.</p></div>
  </div>;
}
