import type { Metadata } from "next";
import { SettingsForm } from "../../components/settings-form";
import { PageHeader } from "../../components/ui";
import { getBudget, getExchangeRate } from "../../lib/cost-lab-data";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const [budget, exchangeRate] = await Promise.all([getBudget(), getExchangeRate()]);
  return <div className="page-stack"><PageHeader eyebrow="Connected configuration" title="Settings" description="A read-only view of the configuration Cost Lab actually uses. Unconfigured values are never filled with samples." /><SettingsForm budget={budget} exchangeRate={exchangeRate} /></div>;
}
