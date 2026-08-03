import type { Metadata } from "next";
import { ToolCosts } from "../../components/tool-costs";
import { MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabDetail } from "../../lib/cost-lab-data";
import { resolveCostPeriodSelection } from "../../lib/cost-periods";

export const metadata: Metadata = { title: "Tools & Subscriptions" };
export const revalidate = 60;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function ToolsPage({ searchParams }: { searchParams: SearchParams }) {
  const selection = resolveCostPeriodSelection(await searchParams);
  const { subscriptions } = await getCostLabDetail({ subscriptions: true, reportingPeriod: selection.current });
  const active = subscriptions.filter((item) => item.status === "active");
  const monthly = active.reduce((sum, item) => sum + item.monthlyCost, 0);
  const development = active.filter((item) => item.classification === "development expense").reduce((sum, item) => sum + item.monthlyCost, 0);
  const shared = active.filter((item) => item.classification === "shared expense").reduce((sum, item) => sum + item.monthlyCost, 0);
  const periodCost = active.reduce((sum, item) => {
    const effectiveStart = Math.max(selection.current.start.getTime(), new Date(`${item.startDate}T00:00:00Z`).getTime());
    const activeDays = Math.max(0, (selection.current.endExclusive.getTime() - effectiveStart) / 86_400_000);
    return sum + item.monthlyCost * activeDays / (365.2425 / 12);
  }, 0);
  const renewals = active
    .filter((item) => item.renewalDate && item.renewalDate >= selection.current.startInput && item.renewalDate <= selection.current.endInput)
    .sort((a, b) => a.renewalDate!.localeCompare(b.renewalDate!));
  const nextRenewal = renewals[0];

  return <div className="page-stack">
    <PageHeader eyebrow="Fixed and semi-fixed costs" title="Tools & subscriptions" description={`Subscriptions active by ${selection.current.endInput}. Fixed costs are estimated for the selected range without period comparison.`} />
    <div className="metrics-grid">
      <MetricCard label="Estimated period cost" value={`$${periodCost.toFixed(2)}`} delta={<span>{selection.current.label}</span>} explanation="Monthly-normalized active subscription costs prorated across days in the selected reporting period and after each subscription start date." />
      <MetricCard label="Monthly recurring" value={`$${monthly.toFixed(2)}`} delta={<span>{active.length} active {active.length === 1 ? "subscription" : "subscriptions"}</span>} explanation="Current monthly-normalized amount for subscriptions that had started by the end of this reporting period." />
      <MetricCard label="Development expense" value={`$${development.toFixed(2)}`} delta={<span>{monthly ? `${Math.round(development / monthly * 100)}% of recurring` : "No recurring costs"}</span>} explanation="Active subscriptions classified as development expense." />
      <MetricCard label="Renewals in period" value={String(renewals.length)} delta={<span>{nextRenewal ? `${nextRenewal.name} · ${nextRenewal.renewalDate}` : "None scheduled"}</span>} explanation="Renewal dates that fall inside the selected reporting period." />
    </div>
    <Section title="Subscriptions in scope" description={`${selection.current.label} · ${shared ? `$${shared.toFixed(2)}/mo shared expense` : "No shared expense"}`}><ToolCosts subscriptions={subscriptions} /></Section>
  </div>;
}
