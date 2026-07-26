import type { Metadata } from "next";
import { UsageTable } from "../../components/usage-table";
import { PageHeader, Section } from "../../components/ui";
import { getUsageEvents } from "../../lib/cost-lab-data";

export const metadata: Metadata = { title: "Usage" };
export const dynamic = "force-dynamic";

export default async function UsagePage() {
  const events = await getUsageEvents();
  return <div className="page-stack"><PageHeader eyebrow="Trace every operation" title="Usage events" description="Search every normalized event currently stored in Cost Lab." /><Section title="All usage" description={`${events.length} connected ${events.length === 1 ? "event" : "events"} across projects, workflows, providers, and models.`}><UsageTable initialEvents={events} /></Section></div>;
}
