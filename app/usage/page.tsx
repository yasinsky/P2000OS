import type { Metadata } from "next";
import { UsageTable } from "../../components/usage-table";
import { PageHeader, Section } from "../../components/ui";
import { usageEvents } from "../../lib/seed-data";

export const metadata: Metadata = { title: "Usage" };

export default function UsagePage() {
  return <div className="page-stack"><PageHeader eyebrow="Trace every operation" title="Usage events" description="Search normalized provider usage and open any event to inspect its rate, formula, source, and warnings." actions={<button className="button secondary">Export CSV</button>} /><Section title="All usage" description="A source-of-truth view across projects, workflows, providers, and models."><UsageTable initialEvents={usageEvents} /></Section></div>;
}
