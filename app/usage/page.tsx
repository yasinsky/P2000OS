import type { Metadata } from "next";
import { UsageTable } from "../../components/usage-table";
import { PageHeader, Section } from "../../components/ui";
import { getCostLabDetail, getUsageEventsPage, type UsageEventPageOptions } from "../../lib/cost-lab-data";
import { resolveCostPeriodSelection } from "../../lib/cost-periods";

export const metadata: Metadata = { title: "Usage" };
export const revalidate = 30;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function UsagePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const selection = resolveCostPeriodSelection(params);
  const single = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
  const requestedSize = Number(single(params.pageSize));
  const pageSize = ([20, 40, 60, 100].includes(requestedSize) ? requestedSize : 20) as UsageEventPageOptions["pageSize"];
  const page = Math.max(1, Number(single(params.page)) || 1);
  const filters = {
    search: single(params.search)?.slice(0, 120) ?? "",
    provider: single(params.provider) ?? "all",
    status: single(params.status) ?? "all",
    source: single(params.source) ?? "all",
  };
  const [usagePage, { telemetry }] = await Promise.all([
    getUsageEventsPage(selection.current, {
      page,
      pageSize,
      search: filters.search || undefined,
      provider: filters.provider === "all" ? undefined : filters.provider,
      status: filters.status === "success" || filters.status === "failed" || filters.status === "partial" ? filters.status : undefined,
      source: filters.source === "estimated" || filters.source === "provider-reported" || filters.source === "confirmed" ? filters.source : undefined,
    }),
    getCostLabDetail({ telemetry: true }),
  ]);
  if (!telemetry) throw new Error("Cost Lab telemetry was not loaded");
  return <div className="page-stack"><PageHeader eyebrow="Trace every operation" title="Usage events" description="Search every normalized event currently stored in Cost Lab." />
    {telemetry.total_router_attempts === 0 && telemetry.total_usage_events === 0 ? <div className="empty-state"><strong>No provider usage recorded yet</strong><p>The normalized ledger will populate after the first billable AI or supporting-tool operation.</p></div> : null}
    {telemetry.unmapped_router_attempts > 0 ? <div className="alert-stack"><div className="alert-banner danger"><span className="alert-icon">!</span><div><strong>Telemetry gap: {telemetry.unmapped_router_attempts} router {telemetry.unmapped_router_attempts === 1 ? "attempt has" : "attempts have"} no normalized event</strong><p>Run the authenticated repair command <code>{telemetry.repair_endpoint}</code>. Missing attempts are retained in the durable router ledger.</p></div></div></div> : null}
    <Section title="Usage in period" description={`${usagePage.total} connected ${usagePage.total === 1 ? "event" : "events"} · ${selection.current.label}.`}><UsageTable events={usagePage.events} total={usagePage.total} page={page} pageSize={pageSize} filters={filters} providers={usagePage.providers} /></Section>
  </div>;
}
