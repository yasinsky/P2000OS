import type { Metadata } from "next";
import Link from "next/link";
import { BarChart, BreakdownBars, Donut } from "../../components/charts";
import { Badge, FreshnessItem, MetricCard, PageHeader, Section } from "../../components/ui";
import { budget, dailySpend, issues, spendThisMonth, usageEvents } from "../../lib/seed-data";

export const metadata: Metadata = {
  title: "AI Cost Lab",
  description: "Track AI usage, understand every cost, and spot issues before they grow.",
};

const monthEvents = usageEvents.filter((event) => new Date(event.timestamp) >= new Date("2026-07-01T00:00:00Z"));
const successful = monthEvents.filter((event) => event.status === "success");
const failed = monthEvents.filter((event) => event.status === "failed");
const projection = spendThisMonth / 19 * 31;

function aggregateBy(key: "providerName" | "workflow" | "model") {
  const totals = new Map<string, number>();
  monthEvents.forEach((event) => totals.set(event[key], (totals.get(event[key]) ?? 0) + (event.estimatedCostUsd ?? 0)));
  return [...totals.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 4);
}

export default function AiCostLabPage() {
  const budgetPercent = Math.round((spendThisMonth / budget.amount) * 100);
  const lastSuccess = usageEvents.find((event) => event.status === "success");
  const lastFailure = usageEvents.find((event) => event.status === "failed");
  return <div className="page-stack">
    <PageHeader eyebrow="PMM OS · July 2026" title="AI spend, with every number explained" description="See what you spent, what caused it, and what needs attention — without opening a billing console." actions={<><button className="button secondary">Last 30 days⌄</button><Link className="button primary" href="/usage">Explore usage</Link></>} />
    <div className="alert-stack">
      <Link href="/issues" className="alert-banner danger"><span className="alert-icon">!</span><div><strong>1 unresolved cost and 3 recent failures need attention</strong><p>An unknown OpenAI model has no rate, and provider timeouts raised today’s workflow failure rate.</p></div><span className="alert-action">Review issues →</span></Link>
      <div className="alert-banner warning"><span className="alert-icon">↗</span><div><strong>Projected spend is ${projection.toFixed(2)}</strong><p>At the current pace, PMM OS will use {Math.round(projection)}% of its $100 monthly budget.</p></div><span className="alert-action">View forecast</span></div>
    </div>
    <div className="metrics-grid hero-metrics">
      <MetricCard label="Spend today" value="$4.28" delta={<><Badge tone="warning">↑ 12%</Badge><span>vs. daily average</span></>} explanation="Estimated from today's successful and failed usage events using the rate effective at each event timestamp." />
      <MetricCard label="Spend this month" value={`$${spendThisMonth.toFixed(2)}`} delta={<span>{budgetPercent}% of $100 budget</span>} explanation={`${monthEvents.length} July events contribute to this total. One event with an unresolved rate is excluded.`} />
      <MetricCard label="Projected month-end" value={`$${projection.toFixed(2)}`} delta={<span>Based on 19 elapsed days</span>} explanation="Current month spend divided by elapsed days, then multiplied by 31. This is a simple run-rate forecast." tone={projection > budget.amount ? "danger" : "warning"} />
      <MetricCard label="Spend in SEK" value={`${(spendThisMonth * 9.42).toFixed(2)} kr`} delta={<span>1 USD = 9.42 SEK</span>} explanation="Converted using the manual USD/SEK rate effective 16 July 2026. One older event could not be converted." />
    </div>
    <div className="overview-grid">
      <Section title="Daily spend" description="Estimated USD · 1–19 July" action={<Badge tone="neutral">$2.82 daily avg.</Badge>} className="span-2"><BarChart data={dailySpend} highlightLast /><div className="chart-footer"><span>1 Jul</span><span>19 Jul</span></div></Section>
      <Section title="Monthly budget" description="July 2026"><Donut value={spendThisMonth} total={budget.amount} label="used" /><div className="budget-thresholds"><span>Next alert</span><strong>75% · $75.00</strong></div></Section>
      <Section title="Spend by provider" description="Estimated USD this month"><BreakdownBars data={aggregateBy("providerName")} /></Section>
      <Section title="Spend by workflow" description="Click through to source events" action={<Link href="/costs" className="text-link">Full breakdown →</Link>}><BreakdownBars data={aggregateBy("workflow")} /></Section>
      <Section title="Spend by model" description="Estimated USD this month"><BreakdownBars data={aggregateBy("model")} /></Section>
      <Section title="Input vs. output token cost" description="Where token spend comes from"><BreakdownBars data={[{ label: "Output tokens", value: 31.42 }, { label: "Input tokens", value: 16.81 }, { label: "Reasoning tokens", value: 3.27 }, { label: "Cached input", value: 1.16 }]} /></Section>
    </div>
    <div className="metrics-grid compact-metrics">
      <MetricCard label="Total AI requests" value={monthEvents.length.toLocaleString()} delta={<span>{successful.length} successful</span>} explanation="Every normalized usage event received for PMM OS in July." />
      <MetricCard label="Failed requests" value={String(failed.length)} delta={<Badge tone="danger">{((failed.length / monthEvents.length) * 100).toFixed(1)}% fail rate</Badge>} explanation="Events whose normalized status is failed. Retried provider calls remain part of the same event." />
      <MetricCard label="Avg. cost / success" value={`$${(spendThisMonth / successful.length).toFixed(3)}`} delta={<span>Successful events only</span>} explanation="Estimated July spend divided by successful usage events with resolved costs." />
      <MetricCard label="Most expensive workflow" value="Daily competitor brief" delta={<span>$1.18 average run</span>} explanation="Ranked by total resolved cost across all successful operations in the workflow." />
      <MetricCard label="Most expensive model" value="Claude Sonnet 4.5" delta={<span>$22.84 this month</span>} explanation="The model with the highest total resolved usage cost in July." />
    </div>
    <div className="overview-grid lower-grid">
      <Section title="Data freshness" description="The latest source updates"><div className="freshness-grid"><FreshnessItem label="Last usage event" value="3 min ago" /><FreshnessItem label="Exchange rate" value="3 days ago" /><FreshnessItem label="Provider import" value="2 hours ago" /><FreshnessItem label="Rate table" value="4 days ago" /><FreshnessItem label="Firecrawl rate" value="9 days ago" stale /></div></Section>
      <Section title="Latest activity" description="Successes, failures, and unresolved costs" action={<Link href="/usage" className="text-link">All usage →</Link>}><div className="activity-list"><Link href={`/usage/${lastSuccess?.id}`}><span className="activity-icon success">✓</span><div><strong>Last successful usage event</strong><p>{lastSuccess?.workflow} · {lastSuccess?.model}</p></div><time>3m</time></Link><Link href={`/usage/${lastFailure?.id}`}><span className="activity-icon danger">!</span><div><strong>Last failed event</strong><p>{lastFailure?.errorMessage}</p></div><time>31m</time></Link><Link href="/issues"><span className="activity-icon warning">?</span><div><strong>{issues.filter((issue) => issue.status === "open").length} open diagnostic issues</strong><p>1 high severity · 3 need action</p></div><time>Now</time></Link></div></Section>
    </div>
    <div className="source-note"><span>i</span><p><strong>How this page is calculated.</strong> Totals use the historical provider rate stored with each event. Estimated, provider-reported, confirmed, and unresolved values remain separate. <Link href="/providers">Inspect rates and formulas →</Link></p></div>
  </div>;
}
