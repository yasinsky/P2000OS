import type { Metadata } from "next";
import { SettingsForm } from "../../components/settings-form";
import { PageHeader } from "../../components/ui";
import { getCostLabDetail } from "../../lib/cost-lab-data";
import { resolveCostPeriodSelection } from "../../lib/cost-periods";

export const metadata: Metadata = { title: "Settings" };
export const revalidate = 60;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const selection = resolveCostPeriodSelection(await searchParams);
  const asOf = new Date(selection.current.endExclusive.getTime() - 1);
  const { budget, exchangeRate } = await getCostLabDetail({ budget: true, exchangeRate: true }, asOf);
  return <div className="page-stack"><PageHeader eyebrow="Connected configuration" title="Settings" description={`Read-only budget and exchange-rate configuration effective at the end of ${selection.current.label}.`} /><SettingsForm budget={budget} exchangeRate={exchangeRate} /></div>;
}
