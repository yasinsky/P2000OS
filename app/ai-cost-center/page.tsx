import type { Metadata } from "next";
import Link from "next/link";
import { BarChart, BreakdownBars, Donut } from "../../components/charts";
import { Badge, FreshnessItem, MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabOverview } from "../../lib/cost-lab-data";
import {
  ageInDays,
  nextBudgetThreshold,
  relativeTime,
} from "../../lib/cost-lab-metrics";
import { resolveCostPeriodSelection } from "../../lib/cost-periods";
import { measureOperation } from "../../lib/monitoring";

export const metadata: Metadata = {
  title: "AI Cost Lab",
  description: "Track AI and supporting tool usage, understand every cost, and spot issues before they grow.",
};
export const revalidate = 30;

function usd(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AiCostLabPage({ searchParams }: { searchParams: SearchParams }) {
  const now = new Date();
  const selection = resolveCostPeriodSelection(await searchParams, now);
  const overview = await measureOperation("page", "/ai-cost-center", () => getCostLabOverview(selection.current, now));
  const { summary, issues, dailySpend, providerSpend, workflowSpend, modelSpend,
    componentSpend, activity, rates, budget, exchangeRate, telemetry } = overview;
  const period = selection.current;
  const periodDays = Math.max(1, Math.round((period.endExclusive.getTime() - period.start.getTime()) / 86_400_000));
  const spendInPeriod = summary.spendUsd;
  const finalDaySpend = summary.spendTodayUsd;
  const runRate = spendInPeriod / periodDays * (365.2425 / 12);
  const budgetPercent = budget?.amount ? Math.round(runRate / budget.amount * 100) : null;
  const nextThreshold = nextBudgetThreshold(runRate, budget);
  const avgDaily = spendInPeriod / periodDays;
  const dailyDelta = avgDaily ? Math.round((finalDaySpend / avgDaily - 1) * 100) : null;
  const avgSuccess = summary.successfulResolvedEvents
    ? summary.successfulSpendUsd / summary.successfulResolvedEvents
    : null;
  const mostExpensiveWorkflow = workflowSpend[0];
  const mostExpensiveModel = modelSpend[0];
  const { lastSuccess, lastFailure } = activity;
  const stalestRate = rates.stalest;
  const latestRateVerification = rates.latestVerification;

  return <div className="page-stack">
    <PageHeader eyebrow={`PMM OS · ${period.label}`} title="AI spend, with every number explained" description="All usage totals follow the reporting period above. Operational health and verification freshness remain current." actions={<Link className="button primary" href={`/usage?range=custom&start=${period.startInput}&end=${period.endInput}`}>Explore usage</Link>} />
    {telemetry.total_router_attempts === 0 && telemetry.total_usage_events === 0 ? <div className="empty-state"><strong>No provider usage recorded yet</strong><p>The internal Cost Lab sink is ready. Billable AI and supporting tool operations will appear after their first completed provider call.</p></div> : null}
    {telemetry.unmapped_router_attempts > 0 ? <div className="alert-stack">
      <div className="alert-banner danger"><span className="alert-icon">!</span><div><strong>{telemetry.unmapped_router_attempts} durable router {telemetry.unmapped_router_attempts === 1 ? "attempt is" : "attempts are"} missing from Cost Lab</strong><p>Use the authenticated repair command <code>{telemetry.repair_endpoint}</code>. The ledger remains visibly degraded until every attempt is mapped or diagnosed.</p></div></div>
    </div> : null}
    {summary.unresolvedEvents || issues.open ? <div className="alert-stack">
      <Link href="/issues" className="alert-banner danger"><span className="alert-icon">!</span><div><strong>{summary.unresolvedEvents} unresolved {summary.unresolvedEvents === 1 ? "cost" : "costs"} and {issues.open} open {issues.open === 1 ? "issue" : "issues"}</strong><p>{issues.high ? `${issues.high} high-priority issue${issues.high === 1 ? "" : "s"} need attention.` : "Review the diagnostic queue for details."}</p></div><span className="alert-action">Review issues →</span></Link>
    </div> : null}
    {budget ? <div className="alert-stack"><div className="alert-banner warning"><span className="alert-icon">↗</span><div><strong>30-day run rate is {usd(runRate)}</strong><p>Spend in the selected period implies {Math.round(runRate / budget.amount * 100)}% of the {usd(budget.amount)} monthly budget.</p></div></div></div> : null}
    <div className="metrics-grid hero-metrics">
      <MetricCard label="Spend in period" value={usd(spendInPeriod)} delta={<span>{summary.totalEvents} recorded events</span>} explanation={`${summary.totalEvents} events are in ${period.label}; ${summary.unresolvedEvents} unresolved events are excluded from the total.`} />
      <MetricCard label="Average daily spend" value={usd(avgDaily)} delta={dailyDelta == null ? <span>No daily baseline yet</span> : <><Badge tone={dailyDelta > 0 ? "warning" : "positive"}>{dailyDelta > 0 ? "↑" : "↓"} {Math.abs(dailyDelta)}%</Badge><span>final day vs. average</span></>} explanation={`Selected-period spend divided across ${periodDays} calendar days.`} />
      <MetricCard label="30-day run rate" value={usd(runRate)} delta={<span>{budgetPercent == null ? `Based on ${periodDays} days` : `${budgetPercent}% of ${usd(budget!.amount)} budget`}</span>} explanation="Average daily spend in the selected period multiplied by the average number of days in a month." tone={budget && runRate > budget.amount ? "danger" : undefined} />
      <MetricCard label="Spend in SEK" value={summary.sekEvents ? `${summary.spendSek.toFixed(2)} kr` : "Unavailable"} delta={<span>{summary.missingSek ? `${summary.missingSek} event${summary.missingSek === 1 ? "" : "s"} missing conversion` : exchangeRate ? `Latest rate ${exchangeRate.rate} SEK/USD` : "No exchange rate configured"}</span>} explanation="Sum of the SEK amount stored on each event using the exchange rate effective at that event timestamp; values are not reconverted with today's rate." />
    </div>
    <div className="overview-grid">
      <Section title="Daily spend" description={`Estimated USD · ${period.label}`} action={<Badge tone="neutral">{usd(avgDaily)} daily avg.</Badge>} className="span-2"><BarChart data={dailySpend} highlightLast /><div className="chart-footer"><span>{period.startInput}</span><span>{period.endInput}</span></div></Section>
      <Section title="Monthly budget context" description="Selected-period 30-day run rate">{budget ? <><Donut value={runRate} total={budget.amount} label="run rate" /><div className="budget-thresholds"><span>Next alert</span><strong>{nextThreshold ? `${nextThreshold.percent}% · ${usd(nextThreshold.amount)}` : "No higher threshold"}</strong></div></> : <div className="empty-state"><strong>No active budget</strong><p>Budget context is hidden until a PMM OS budget is configured.</p></div>}</Section>
      <Section title="Spend by provider" description={`Estimated USD · ${period.label}`}><BreakdownBars data={providerSpend} /></Section>
      <Section title="Spend by workflow" description={`Connected usage · ${period.label}`} action={<Link href={`/costs?range=custom&start=${period.startInput}&end=${period.endInput}`} className="text-link">Full breakdown →</Link>}><BreakdownBars data={workflowSpend} /></Section>
      <Section title="Spend by model" description={`Estimated USD · ${period.label}`}><BreakdownBars data={modelSpend} /></Section>
      <Section title="Cost by billable unit" description="Aggregated from each event's linked rate"><BreakdownBars data={componentSpend} /></Section>
    </div>
    <div className="metrics-grid compact-metrics">
      <MetricCard label="Provider operations" value={summary.totalEvents.toLocaleString()} delta={<span>{summary.successfulEvents} successful</span>} explanation={`Every normalized AI or supporting-tool usage event timestamped in ${period.label}.`} />
      <MetricCard label="Failed requests" value={String(summary.failedEvents)} delta={<Badge tone={summary.failedEvents ? "danger" : "positive"}>{summary.totalEvents ? `${(summary.failedEvents / summary.totalEvents * 100).toFixed(1)}% fail rate` : "No requests"}</Badge>} explanation="Events whose normalized status is failed." />
      <MetricCard label="Avg. cost / success" value={avgSuccess == null ? "Unavailable" : usd(avgSuccess)} delta={<span>{summary.successfulResolvedEvents} resolved successes</span>} explanation="Estimated cost of successful, resolved events divided by their count." />
      <MetricCard label="Most expensive workflow" value={mostExpensiveWorkflow?.label ?? "No data"} delta={<span>{mostExpensiveWorkflow ? `${usd(mostExpensiveWorkflow.value)} in period` : "No resolved events"}</span>} explanation="Workflow with the highest total resolved estimated cost in the selected period." />
      <MetricCard label="Most expensive model" value={mostExpensiveModel?.label ?? "No data"} delta={<span>{mostExpensiveModel ? `${usd(mostExpensiveModel.value)} in period` : "No resolved events"}</span>} explanation="Model with the highest total resolved estimated cost in the selected period." />
    </div>
    <div className="overview-grid lower-grid">
      <Section title="Data freshness" description="Latest connected source timestamps"><div className="freshness-grid"><FreshnessItem label="Last usage event" value={relativeTime(summary.latestReceivedAt, now)} /><FreshnessItem label="Exchange rate" value={exchangeRate ? relativeTime(exchangeRate.importedAt, now) : "Not configured"} stale={!exchangeRate} /><FreshnessItem label="Rate table" value={latestRateVerification ? relativeTime(latestRateVerification, now) : "No active rates"} stale={!rates.active} />{stalestRate ? <FreshnessItem label={`${stalestRate.name} rate`} value={`${ageInDays(stalestRate.lastVerifiedAt, now)}d since verification`} stale={ageInDays(stalestRate.lastVerifiedAt, now) > 7} /> : null}</div></Section>
      <Section title="Latest activity" description="Recorded successes, failures, and diagnostics" action={<Link href="/usage" className="text-link">All usage →</Link>}><div className="activity-list">{lastSuccess ? <Link href={`/usage/${lastSuccess.id}`}><span className="activity-icon success">✓</span><div><strong>Last successful usage event</strong><p>{lastSuccess.workflow} · {lastSuccess.model}</p></div><time>{relativeTime(lastSuccess.receivedAt, now)}</time></Link> : <div className="empty-state"><strong>No successful usage yet</strong></div>}{lastFailure ? <Link href={`/usage/${lastFailure.id}`}><span className="activity-icon danger">!</span><div><strong>Last failed event</strong><p>{lastFailure.errorMessage ?? `${lastFailure.workflow} failed`}</p></div><time>{relativeTime(lastFailure.receivedAt, now)}</time></Link> : null}<Link href="/issues"><span className="activity-icon warning">?</span><div><strong>{issues.open} open diagnostic {issues.open === 1 ? "issue" : "issues"}</strong><p>{issues.high} high priority</p></div><time>Now</time></Link></div></Section>
    </div>
    <div className="source-note"><span>i</span><p><strong>How this page is calculated.</strong> Operational totals are internal estimates based on the rate version linked to each stored event. Provider-reported costs and invoice-confirmed costs remain separate; these totals are not an invoice. <Link href="/providers">Inspect rates and formulas →</Link></p></div>
  </div>;
}
