import type { Metadata } from "next";
import { ToolCosts } from "../../components/tool-costs";
import { MetricCard, PageHeader, Section } from "../../components/ui";

export const metadata: Metadata = { title: "Tools & Subscriptions" };

export default function ToolsPage() {
  return <div className="page-stack"><PageHeader eyebrow="Fixed and semi-fixed costs" title="Tools & subscriptions" description="Keep recurring development, production, shared, and experimental expenses separate from usage-based AI costs." actions={<button className="button primary">+ Add subscription</button>} /><div className="metrics-grid"><MetricCard label="Monthly recurring" value="$60.00" delta={<span>2 active subscriptions</span>} explanation="Normalized monthly amount for every active fixed or semi-fixed tool." /><MetricCard label="Development expense" value="$40.00" delta={<span>67% of recurring</span>} explanation="Subscriptions classified as development expense. These can be excluded from product unit economics." /><MetricCard label="Shared expense" value="$20.00" delta={<span>Hosting</span>} explanation="Costs shared between development and production use." /><MetricCard label="Next renewal" value="1 Aug" delta={<span>Cursor Business · $40</span>} explanation="The earliest upcoming renewal among active subscriptions." /></div><Section title="Active subscriptions" description="Billing is normalized to a monthly view."><ToolCosts /></Section><Section title="What belongs here?" description="A simple boundary between fixed and metered costs"><div className="two-column-note"><div><BadgeLabel label="Track here" tone="positive" /><p>Coding assistants, hosting plans, database plans, domains, monitoring, email and scraping subscriptions.</p></div><div><BadgeLabel label="Track in Usage" tone="warning" /><p>Token usage, per-request services, searches, pages, browser minutes, storage and other metered operations.</p></div></div></Section></div>;
}

function BadgeLabel({ label, tone }: { label: string; tone: string }) { return <span className={`badge badge-${tone}`}>{label}</span>; }
