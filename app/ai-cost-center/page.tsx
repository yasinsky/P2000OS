import type { Metadata } from "next";
import Link from "next/link";
import { BarChart, BreakdownBars, Donut } from "../../components/charts";
import { Badge, FreshnessItem, MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabSnapshot } from "../../lib/cost-lab-data";
import {
  aggregateCost,
  ageInDays,
  componentCosts,
  dailySpend,
  monthEvents,
  nextBudgetThreshold,
  periodFor,
  relativeTime,
  sumEstimated,
} from "../../lib/cost-lab-metrics";

export const metadata: Metadata = {
  title: "AI Cost Lab",
  description: "Track AI usage, understand every cost, and spot issues before they grow.",
};
export const dynamic = "force-dynamic";

function usd(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

export default async function AiCostLabPage() {
  const now = new Date();
  const { events, rates, issues, budget, exchangeRate, telemetry } = await getCostLabSnapshot(now);
  const period = periodFor(now);
  const currentEvents = monthEvents(events, now);
  const successful = currentEvents.filter((event) => event.status === "success");
  const successfulResolved = successful.filter((event) => event.estimatedCostUsd != null);
  const failed = currentEvents.filter((event) => event.status === "failed");
  const unresolved = currentEvents.filter((event) => event.calculationStatus === "unresolved");
  const openIssues = issues.filter((issue) => issue.status === "open");
  const highIssues = openIssues.filter((issue) => issue.severity === "high" || issue.severity === "critical");
  const spendThisMonth = sumEstimated(currentEvents);
  const spendToday = sumEstimated(currentEvents.filter((event) => event.timestamp.slice(0, 10) === now.toISOString().slice(0, 10)));
  const spendSek = currentEvents.reduce((sum, event) => sum + (event.estimatedCostSek ?? 0), 0);
  const missingSek = currentEvents.filter((event) => event.estimatedCostUsd != null && event.estimatedCostSek == null).length;
  const projection = period.elapsedDays ? spendThisMonth / period.elapsedDays * period.days : 0;
  const budgetPercent = budget?.amount ? Math.round(spendThisMonth / budget.amount * 100) : null;
  const nextThreshold = nextBudgetThreshold(spendThisMonth, budget);
  const avgDaily = period.elapsedDays ? spendThisMonth / period.elapsedDays : 0;
  const dailyDelta = avgDaily ? Math.round((spendToday / avgDaily - 1) * 100) : null;
  const avgSuccess = successfulResolved.length
    ? sumEstimated(successfulResolved) / successfulResolved.length
    : null;
  const mostExpensiveWorkflow = aggregateCost(currentEvents, "workflow", 1)[0];
  const mostExpensiveModel = aggregateCost(currentEvents, "model", 1)[0];
  const lastSuccess = events.find((event) => event.status === "success");
  const lastFailure = events.find((event) => event.status === "failed");
  const activeRates = rates.filter((rate) => rate.status === "active");
  const stalestRate = [...activeRates].sort((a, b) => a.lastVerifiedAt.localeCompare(b.lastVerifiedAt))[0];
  const latestRateVerification = activeRates.length
    ? new Date(Math.max(...activeRates.map((rate) => new Date(`${rate.lastVerifiedAt}T00:00:00Z`).getTime()))).toISOString()
    : null;

  return <div className="page-stack">
    <PageHeader eyebrow={`PMM OS · ${period.label}`} title="AI spend, with every number explained" description="All totals below are calculated from connected Cost Lab records. Missing configuration is shown explicitly." actions={<Link className="button primary" href="/usage">Explore usage</Link>} />
    {telemetry.total_router_attempts === 0 && telemetry.total_usage_events === 0 ? <div className="empty-state"><strong>No AI usage recorded yet</strong><p>The internal Cost Lab sink is ready. Billable AI operations will appear here after their first completed provider call.</p></div> : null}
    {telemetry.unmapped_router_attempts > 0 ? <div className="alert-stack">
      <div className="alert-banner danger"><span className="alert-icon">!</span><div><strong>{telemetry.unmapped_router_attempts} durable router {telemetry.unmapped_router_attempts === 1 ? "attempt is" : "attempts are"} missing from Cost Lab</strong><p>Use the authenticated repair command <code>{telemetry.repair_endpoint}</code>. The ledger remains visibly degraded until every attempt is mapped or diagnosed.</p></div></div>
    </div> : null}
    {unresolved.length || openIssues.length ? <div className="alert-stack">
      <Link href="/issues" className="alert-banner danger"><span className="alert-icon">!</span><div><strong>{unresolved.length} unresolved {unresolved.length === 1 ? "cost" : "costs"} and {openIssues.length} open {openIssues.length === 1 ? "issue" : "issues"}</strong><p>{highIssues.length ? `${highIssues.length} high-priority issue${highIssues.length === 1 ? "" : "s"} need attention.` : "Review the diagnostic queue for details."}</p></div><span className="alert-action">Review issues →</span></Link>
    </div> : null}
    {budget ? <div className="alert-stack"><div className="alert-banner warning"><span className="alert-icon">↗</span><div><strong>Projected spend is {usd(projection)}</strong><p>At the current pace, PMM OS will use {Math.round(projection / budget.amount * 100)}% of its {usd(budget.amount)} monthly budget.</p></div></div></div> : null}
    <div className="metrics-grid hero-metrics">
      <MetricCard label="Spend today" value={usd(spendToday)} delta={dailyDelta == null ? <span>No daily baseline yet</span> : <><Badge tone={dailyDelta > 0 ? "warning" : "positive"}>{dailyDelta > 0 ? "↑" : "↓"} {Math.abs(dailyDelta)}%</Badge><span>vs. month daily average</span></>} explanation="Sum of stored estimated USD costs for events timestamped today." />
      <MetricCard label="Spend this month" value={usd(spendThisMonth)} delta={<span>{budgetPercent == null ? "No active budget" : `${budgetPercent}% of ${usd(budget!.amount)} budget`}</span>} explanation={`${currentEvents.length} events are in ${period.label}; ${unresolved.length} unresolved events are excluded from the total.`} />
      <MetricCard label="Projected month-end" value={usd(projection)} delta={<span>Based on {period.elapsedDays} elapsed days</span>} explanation="Current-month estimated spend divided by elapsed calendar days and multiplied by the number of days in the month." tone={budget && projection > budget.amount ? "danger" : undefined} />
      <MetricCard label="Spend in SEK" value={currentEvents.some((event) => event.estimatedCostSek != null) ? `${spendSek.toFixed(2)} kr` : "Unavailable"} delta={<span>{missingSek ? `${missingSek} event${missingSek === 1 ? "" : "s"} missing conversion` : exchangeRate ? `Latest rate ${exchangeRate.rate} SEK/USD` : "No exchange rate configured"}</span>} explanation="Sum of the SEK amount stored on each event using the exchange rate effective at that event timestamp; values are not reconverted with today's rate." />
    </div>
    <div className="overview-grid">
      <Section title="Daily spend" description={`Estimated USD · 1–${period.elapsedDays} ${period.shortMonth}`} action={<Badge tone="neutral">{usd(avgDaily)} daily avg.</Badge>} className="span-2"><BarChart data={dailySpend(currentEvents, now)} highlightLast /><div className="chart-footer"><span>1 {period.shortMonth}</span><span>{period.elapsedDays} {period.shortMonth}</span></div></Section>
      <Section title="Monthly budget" description={period.label}>{budget ? <><Donut value={spendThisMonth} total={budget.amount} label="used" /><div className="budget-thresholds"><span>Next alert</span><strong>{nextThreshold ? `${nextThreshold.percent}% · ${usd(nextThreshold.amount)}` : "No higher threshold"}</strong></div></> : <div className="empty-state"><strong>No active budget</strong><p>Budget progress is hidden until a PMM OS budget is configured.</p></div>}</Section>
      <Section title="Spend by provider" description="Estimated USD this month"><BreakdownBars data={aggregateCost(currentEvents, "providerName")} /></Section>
      <Section title="Spend by workflow" description="Connected usage this month" action={<Link href="/costs" className="text-link">Full breakdown →</Link>}><BreakdownBars data={aggregateCost(currentEvents, "workflow")} /></Section>
      <Section title="Spend by model" description="Estimated USD this month"><BreakdownBars data={aggregateCost(currentEvents, "model")} /></Section>
      <Section title="Cost by billable unit" description="Recalculated with each event's linked rate"><BreakdownBars data={componentCosts(currentEvents, rates)} /></Section>
    </div>
    <div className="metrics-grid compact-metrics">
      <MetricCard label="Total AI requests" value={currentEvents.length.toLocaleString()} delta={<span>{successful.length} successful</span>} explanation={`Every normalized usage event timestamped in ${period.label}.`} />
      <MetricCard label="Failed requests" value={String(failed.length)} delta={<Badge tone={failed.length ? "danger" : "positive"}>{currentEvents.length ? `${(failed.length / currentEvents.length * 100).toFixed(1)}% fail rate` : "No requests"}</Badge>} explanation="Events whose normalized status is failed." />
      <MetricCard label="Avg. cost / success" value={avgSuccess == null ? "Unavailable" : usd(avgSuccess)} delta={<span>{successfulResolved.length} resolved successes</span>} explanation="Estimated cost of successful, resolved events divided by their count." />
      <MetricCard label="Most expensive workflow" value={mostExpensiveWorkflow?.label ?? "No data"} delta={<span>{mostExpensiveWorkflow ? `${usd(mostExpensiveWorkflow.value)} this month` : "No resolved events"}</span>} explanation="Workflow with the highest total resolved estimated cost this month." />
      <MetricCard label="Most expensive model" value={mostExpensiveModel?.label ?? "No data"} delta={<span>{mostExpensiveModel ? `${usd(mostExpensiveModel.value)} this month` : "No resolved events"}</span>} explanation="Model with the highest total resolved estimated cost this month." />
    </div>
    <div className="overview-grid lower-grid">
      <Section title="Data freshness" description="Latest connected source timestamps"><div className="freshness-grid"><FreshnessItem label="Last usage event" value={relativeTime(events[0]?.receivedAt ?? null, now)} /><FreshnessItem label="Exchange rate" value={exchangeRate ? relativeTime(exchangeRate.importedAt, now) : "Not configured"} stale={!exchangeRate} /><FreshnessItem label="Rate table" value={latestRateVerification ? relativeTime(latestRateVerification, now) : "No active rates"} stale={!activeRates.length} />{stalestRate ? <FreshnessItem label={`${stalestRate.name} rate`} value={`${ageInDays(stalestRate.lastVerifiedAt, now)}d since verification`} stale={ageInDays(stalestRate.lastVerifiedAt, now) > 7} /> : null}</div></Section>
      <Section title="Latest activity" description="Recorded successes, failures, and diagnostics" action={<Link href="/usage" className="text-link">All usage →</Link>}><div className="activity-list">{lastSuccess ? <Link href={`/usage/${lastSuccess.id}`}><span className="activity-icon success">✓</span><div><strong>Last successful usage event</strong><p>{lastSuccess.workflow} · {lastSuccess.model}</p></div><time>{relativeTime(lastSuccess.receivedAt, now)}</time></Link> : <div className="empty-state"><strong>No successful usage yet</strong></div>}{lastFailure ? <Link href={`/usage/${lastFailure.id}`}><span className="activity-icon danger">!</span><div><strong>Last failed event</strong><p>{lastFailure.errorMessage ?? `${lastFailure.workflow} failed`}</p></div><time>{relativeTime(lastFailure.receivedAt, now)}</time></Link> : null}<Link href="/issues"><span className="activity-icon warning">?</span><div><strong>{openIssues.length} open diagnostic {openIssues.length === 1 ? "issue" : "issues"}</strong><p>{highIssues.length} high priority</p></div><time>Now</time></Link></div></Section>
    </div>
    <div className="source-note"><span>i</span><p><strong>How this page is calculated.</strong> Operational totals are internal estimates based on the rate version linked to each stored event. Provider-reported costs and invoice-confirmed costs remain separate; these totals are not an invoice. <Link href="/providers">Inspect rates and formulas →</Link></p></div>
  </div>;
}
