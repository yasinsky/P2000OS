import type { Metadata } from "next";
import { ToolCosts } from "../../components/tool-costs";
import { MetricCard, PageHeader, Section } from "../../components/ui";
import { getCostLabDetail } from "../../lib/cost-lab-data";

export const metadata: Metadata = { title: "Tools & Subscriptions" };
export const revalidate = 60;

export default async function ToolsPage() {
  const { subscriptions } = await getCostLabDetail({ subscriptions: true });
  const active = subscriptions.filter((item) => item.status === "active");
  const monthly = active.reduce((sum, item) => sum + item.monthlyCost, 0);
  const development = active.filter((item) => item.classification === "development expense").reduce((sum, item) => sum + item.monthlyCost, 0);
  const shared = active.filter((item) => item.classification === "shared expense").reduce((sum, item) => sum + item.monthlyCost, 0);
  const nextRenewal = active.filter((item) => item.renewalDate && new Date(`${item.renewalDate}T00:00:00Z`) >= new Date()).sort((a, b) => a.renewalDate!.localeCompare(b.renewalDate!))[0];
  return <div className="page-stack"><PageHeader eyebrow="Fixed and semi-fixed costs" title="Tools & subscriptions" description="Only database records backed by current bills or contracts should be entered here." /><div className="metrics-grid"><MetricCard label="Monthly recurring" value={`$${monthly.toFixed(2)}`} delta={<span>{active.length} active {active.length === 1 ? "subscription" : "subscriptions"}</span>} explanation="Monthly-normalized amount for active fixed or semi-fixed tool records." /><MetricCard label="Development expense" value={`$${development.toFixed(2)}`} delta={<span>{monthly ? `${Math.round(development / monthly * 100)}% of recurring` : "No recurring costs"}</span>} explanation="Active subscriptions classified as development expense." /><MetricCard label="Shared expense" value={`$${shared.toFixed(2)}`} delta={<span>{active.filter((item) => item.classification === "shared expense").length} records</span>} explanation="Active subscriptions classified as shared expense." /><MetricCard label="Next renewal" value={nextRenewal ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${nextRenewal.renewalDate}T00:00:00Z`)) : "Not scheduled"} delta={<span>{nextRenewal ? `${nextRenewal.name} · $${nextRenewal.monthlyCost.toFixed(2)}/mo` : "No future renewal date"}</span>} explanation="Earliest future renewal among active subscription records." /></div><Section title="Active subscriptions" description="Billing is normalized to a monthly view."><ToolCosts subscriptions={subscriptions} /></Section></div>;
}
