import type { Metadata } from "next";
import { CostExplorer } from "../../components/cost-explorer";
import { BreakdownBars } from "../../components/charts";
import { Badge, MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabSnapshot } from "../../lib/cost-lab-data";
import { aggregateCost, costPerSuccessfulOperation, monthEvents, periodFor, sumConfirmed, sumEstimated, workflowComposition } from "../../lib/cost-lab-metrics";

export const metadata: Metadata = { title: "Costs" };
export const dynamic = "force-dynamic";

export default async function CostsPage() {
  const now = new Date();
  const { events } = await getCostLabSnapshot(now);
  const period = periodFor(now);
  const currentEvents = monthEvents(events, now);
  const resolved = currentEvents.filter((event) => event.estimatedCostUsd != null);
  const successful = resolved.filter((event) => event.status === "success");
  const estimated = sumEstimated(currentEvents);
  const confirmed = sumConfirmed(currentEvents);
  const unresolved = currentEvents.filter((event) => event.calculationStatus === "unresolved").length;
  const costPerSuccess = successful.length ? sumEstimated(successful) / successful.length : null;
  return <div className="page-stack"><PageHeader eyebrow="From totals to causes" title="Cost breakdowns" description="Every value is derived from connected usage events and their linked historical rates." /><div className="metrics-grid"><MetricCard label="Usage-based cost" value={`$${estimated.toFixed(2)}`} delta={<Badge tone="warning">Estimated</Badge>} explanation={`Resolved ${period.label} usage events. Fixed subscriptions are excluded.`} /><MetricCard label="Confirmed cost" value={`$${confirmed.toFixed(2)}`} delta={<span>{currentEvents.filter((event) => event.confirmedCostUsd != null).length} provider-reported events</span>} explanation="Sum of provider-reported costs stored separately from estimates." /><MetricCard label="Cost / successful op." value={costPerSuccess == null ? "Unavailable" : `$${costPerSuccess.toFixed(3)}`} delta={<span>{successful.length} resolved successes</span>} explanation="Estimated cost for successful resolved events divided by their count." /><MetricCard label="Unresolved cost" value={`${unresolved} ${unresolved === 1 ? "event" : "events"}`} delta={unresolved ? <Badge tone="danger">Needs rate</Badge> : <Badge tone="positive">Complete</Badge>} explanation="Saved events with no matching active historical rate. They are excluded from spend totals." /></div><div className="overview-grid"><Section title="Cost by workflow" description={`Total estimated spend · ${period.label}`}><BreakdownBars data={aggregateCost(currentEvents, "workflow", 20)} /></Section><Section title="Cost per successful operation" description="Workflow unit economics"><BreakdownBars data={costPerSuccessfulOperation(currentEvents, 20)} /></Section></div><Section title="Workflow cost composition" description="Average recorded task contribution per successful trace."><CostExplorer workflows={workflowComposition(currentEvents)} /></Section><Section title="Estimated vs. confirmed" description="Confidence levels stay separate"><div className="confidence-comparison"><div><Badge tone="warning">Estimated</Badge><strong>${estimated.toFixed(2)}</strong><p>Calculated from normalized usage and linked rate versions.</p></div><div><Badge tone="positive">Confirmed</Badge><strong>${confirmed.toFixed(2)}</strong><p>Provider-reported costs stored for reconciliation.</p></div><div><Badge tone={unresolved ? "danger" : "positive"}>Unresolved</Badge><strong>{unresolved} {unresolved === 1 ? "event" : "events"}</strong><p>Excluded from totals until an active rate is assigned.</p></div></div></Section></div>;
}
