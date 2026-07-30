import type { Metadata } from "next";
import { UsageTable } from "../../components/usage-table";
import { PageHeader, Section } from "../../components/ui";
import { getCostLabDetail } from "../../lib/cost-lab-data";

export const metadata: Metadata = { title: "Usage" };
export const revalidate = 30;

export default async function UsagePage() {
  const { events, telemetry } = await getCostLabDetail({ events: true, telemetry: true });
  if (!telemetry) throw new Error("Cost Lab telemetry was not loaded");
  return <div className="page-stack"><PageHeader eyebrow="Trace every operation" title="Usage events" description="Search every normalized event currently stored in Cost Lab." />
    {telemetry.total_router_attempts === 0 && telemetry.total_usage_events === 0 ? <div className="empty-state"><strong>No provider usage recorded yet</strong><p>The normalized ledger will populate after the first billable AI or supporting-tool operation.</p></div> : null}
    {telemetry.unmapped_router_attempts > 0 ? <div className="alert-stack"><div className="alert-banner danger"><span className="alert-icon">!</span><div><strong>Telemetry gap: {telemetry.unmapped_router_attempts} router {telemetry.unmapped_router_attempts === 1 ? "attempt has" : "attempts have"} no normalized event</strong><p>Run the authenticated repair command <code>{telemetry.repair_endpoint}</code>. Missing attempts are retained in the durable router ledger.</p></div></div></div> : null}
    {events.length ? <Section title="All usage" description={`${events.length} connected ${events.length === 1 ? "event" : "events"} across projects, workflows, providers, and models.`}><UsageTable initialEvents={events} /></Section> : null}
  </div>;
}
