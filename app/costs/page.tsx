import type { Metadata } from "next";
import { CostExplorer } from "../../components/cost-explorer";
import { BreakdownBars } from "../../components/charts";
import { Badge, MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabCostOverview } from "../../lib/cost-lab-data";
import { periodFor } from "../../lib/cost-lab-metrics";
import { measureOperation } from "../../lib/monitoring";

export const metadata: Metadata = { title: "Costs" };
export const revalidate = 30;

export default async function CostsPage() {
  const now = new Date();
  const { summary, workflowSpend, costPerSuccessfulOperation, workflowComposition } =
    await measureOperation("page", "/costs", () => getCostLabCostOverview(now));
  const period = periodFor(now);
  const costPerSuccess = summary.successfulResolvedEvents
    ? summary.successfulSpend / summary.successfulResolvedEvents
    : null;
  return <div className="page-stack"><PageHeader eyebrow="From totals to causes" title="Cost breakdowns" description="Every value is derived from connected usage events and their linked historical rates." /><div className="metrics-grid"><MetricCard label="Usage-based cost" value={`$${summary.estimated.toFixed(2)}`} delta={<Badge tone="warning">Estimated</Badge>} explanation={`Resolved ${period.label} usage events. Fixed subscriptions are excluded.`} /><MetricCard label="Confirmed cost" value={`$${summary.confirmed.toFixed(2)}`} delta={<span>{summary.confirmedEvents} provider-reported events</span>} explanation="Sum of provider-reported costs stored separately from estimates." /><MetricCard label="Cost / successful op." value={costPerSuccess == null ? "Unavailable" : `$${costPerSuccess.toFixed(3)}`} delta={<span>{summary.successfulResolvedEvents} resolved successes</span>} explanation="Estimated cost for successful resolved events divided by their count." /><MetricCard label="Unresolved cost" value={`${summary.unresolvedEvents} ${summary.unresolvedEvents === 1 ? "event" : "events"}`} delta={summary.unresolvedEvents ? <Badge tone="danger">Needs rate</Badge> : <Badge tone="positive">Complete</Badge>} explanation="Saved events with no matching active historical rate. They are excluded from spend totals." /></div><div className="overview-grid costs-overview-grid"><Section title="Cost by workflow" description={`Total estimated spend by action and company · ${period.label}`} className="cost-breakdown-panel"><BreakdownBars data={workflowSpend} showBars={false} /></Section><Section title="Cost per successful operation" description="Average resolved cost for each successful action" className="cost-breakdown-panel"><BreakdownBars data={costPerSuccessfulOperation} showBars={false} /></Section></div><Section title="Workflow cost composition" description="Average recorded task contribution per successful trace."><CostExplorer workflows={workflowComposition} /></Section><Section title="Estimated vs. confirmed" description="Confidence levels stay separate"><div className="confidence-comparison"><div><Badge tone="warning">Estimated</Badge><strong>${summary.estimated.toFixed(2)}</strong><p>Calculated from normalized usage and linked rate versions.</p></div><div><Badge tone="positive">Confirmed</Badge><strong>${summary.confirmed.toFixed(2)}</strong><p>Provider-reported costs stored for reconciliation.</p></div><div><Badge tone={summary.unresolvedEvents ? "danger" : "positive"}>Unresolved</Badge><strong>{summary.unresolvedEvents} {summary.unresolvedEvents === 1 ? "event" : "events"}</strong><p>Excluded from totals until an active rate is assigned.</p></div></div></Section></div>;
}
