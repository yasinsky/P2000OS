import type { Metadata } from "next";
import { ComparisonBarChart, BarChart, BreakdownBars } from "../../components/charts";
import { CostExplorer } from "../../components/cost-explorer";
import { Badge, MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabCostOverview } from "../../lib/cost-lab-data";
import { percentChange, resolveCostPeriodSelection } from "../../lib/cost-periods";
import { measureOperation } from "../../lib/monitoring";

export const metadata: Metadata = { title: "Costs" };
export const revalidate = 30;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function money(value: number, digits = 2) {
  return `$${value.toFixed(digits)}`;
}

function ChangeBadge({ current, comparison }: { current: number; comparison: number }) {
  const change = percentChange(current, comparison);
  if (change === null) return <Badge tone="danger">New spend</Badge>;
  if (Math.abs(change) < 0.05) return <Badge tone="neutral">No change</Badge>;
  const increased = change > 0;
  return <Badge tone={increased ? "danger" : "positive"}>{increased ? "↑" : "↓"} {Math.abs(change).toFixed(1)}%</Badge>;
}

export default async function CostsPage({ searchParams }: { searchParams: SearchParams }) {
  const now = new Date();
  const selection = resolveCostPeriodSelection(await searchParams, now);
  const [current, comparison] = await measureOperation("page", "/costs", () => Promise.all([
    getCostLabCostOverview(selection.current),
    selection.comparison ? getCostLabCostOverview(selection.comparison) : Promise.resolve(null),
  ]));
  const currentCostPerSuccess = current.summary.successfulResolvedEvents
    ? current.summary.successfulSpend / current.summary.successfulResolvedEvents
    : null;
  const comparisonCostPerSuccess = comparison?.summary.successfulResolvedEvents
    ? comparison.summary.successfulSpend / comparison.summary.successfulResolvedEvents
    : null;
  const versus = selection.comparison ? `vs. ${selection.comparison.label}` : null;

  return <div className="page-stack">
    <PageHeader
      eyebrow="From totals to causes"
      title="Cost breakdowns"
      description="Filter connected usage by date, compare periods, and trace every value back to linked historical rates."
    />
    <div className="metrics-grid">
      <MetricCard
        label="Usage-based cost"
        value={money(current.summary.estimated)}
        delta={comparison ? <><ChangeBadge current={current.summary.estimated} comparison={comparison.summary.estimated} /><span>{versus}</span></> : <Badge tone="warning">Estimated</Badge>}
        explanation={`Resolved usage events from ${selection.current.label}. Fixed subscriptions are excluded.`}
      />
      <MetricCard
        label="Confirmed cost"
        value={money(current.summary.confirmed)}
        delta={current.summary.confirmedEvents
          ? comparison ? <><ChangeBadge current={current.summary.confirmed} comparison={comparison.summary.confirmed} /><span>{versus}</span></> : <span>{current.summary.confirmedEvents} reconciled events</span>
          : <span>No provider/invoice reconciliation yet — not “no spend”</span>}
        explanation="Confirmed cost remains $0 until provider-reported or invoice reconciliation is wired and completed; use the estimated total for current spend visibility."
      />
      <MetricCard
        label="Cost / successful op."
        value={currentCostPerSuccess == null ? "Unavailable" : money(currentCostPerSuccess, 3)}
        delta={comparison && currentCostPerSuccess != null && comparisonCostPerSuccess != null
          ? <><ChangeBadge current={currentCostPerSuccess} comparison={comparisonCostPerSuccess} /><span>{versus}</span></>
          : <span>{current.summary.successfulResolvedEvents} resolved successes</span>}
        explanation="Estimated cost for successful resolved events divided by their count. A decrease is shown in green."
      />
      <MetricCard
        label="Unresolved cost"
        value={`${current.summary.unresolvedEvents} ${current.summary.unresolvedEvents === 1 ? "event" : "events"}`}
        delta={comparison
          ? <><ChangeBadge current={current.summary.unresolvedEvents} comparison={comparison.summary.unresolvedEvents} /><span>{versus}</span></>
          : current.summary.unresolvedEvents ? <Badge tone="danger">Needs rate</Badge> : <Badge tone="positive">Complete</Badge>}
        explanation="Saved events with no matching active historical rate. They are excluded from spend totals."
      />
    </div>
    <Section
      title={comparison ? "Daily cost comparison" : "Daily cost"}
      description={comparison ? "Bars align by day in each interval. Red means spend increased; green means it decreased." : selection.current.label}
      action={comparison ? <Badge tone="neutral">{current.dailySpend.length} vs {comparison.dailySpend.length} days</Badge> : undefined}
    >
      {comparison
        ? <ComparisonBarChart current={current.dailySpend} comparison={comparison.dailySpend} currentLabel={selection.current.label} comparisonLabel={selection.comparison?.label ?? "Comparison"} />
        : <BarChart data={current.dailySpend} highlightLast />}
    </Section>
    <div className="overview-grid costs-overview-grid">
      <Section title="Cost by workflow" description={`Total estimated spend by action and company · ${selection.current.label}`} className="cost-breakdown-panel">
        <BreakdownBars data={current.workflowSpend} showBars={false} />
      </Section>
      <Section title="Cost per successful operation" description="Average resolved cost for each successful action" className="cost-breakdown-panel">
        <BreakdownBars data={current.costPerSuccessfulOperation} showBars={false} />
      </Section>
    </div>
    <Section title="Workflow cost composition" description={`Average recorded task contribution per successful trace · ${selection.current.label}`}>
      <CostExplorer workflows={current.workflowComposition} />
    </Section>
    <Section title="Estimated vs. confirmed" description="Confidence levels stay separate">
      <div className="confidence-comparison">
        <div><Badge tone="warning">Estimated</Badge><strong>{money(current.summary.estimated)}</strong><p>Calculated from normalized usage and linked rate versions.</p></div>
        <div><Badge tone="positive">Confirmed</Badge><strong>{money(current.summary.confirmed)}</strong><p>No provider-reported or invoice reconciliation exists yet, so this stays $0 until that is wired up; it does not mean there was no spend.</p></div>
        <div><Badge tone={current.summary.unresolvedEvents ? "danger" : "positive"}>Unresolved</Badge><strong>{current.summary.unresolvedEvents} {current.summary.unresolvedEvents === 1 ? "event" : "events"}</strong><p>Excluded from totals until an active rate is assigned.</p></div>
      </div>
    </Section>
  </div>;
}
