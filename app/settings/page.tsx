import type { Metadata } from "next";
import { SettingsForm } from "../../components/settings-form";
import { PageHeader } from "../../components/ui";
import { getCostLabDetail } from "../../lib/cost-lab-data";
import { resolveCostPeriodSelection } from "../../lib/cost-periods";
import { getServerAiQuotaAdvisor } from "../../lib/ai-routing/service";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const selection = resolveCostPeriodSelection(await searchParams);
  const asOf = new Date(selection.current.endExclusive.getTime() - 1);
  const [{ budget, exchangeRate }, quotas] = await Promise.all([
    getCostLabDetail({ budget: true, exchangeRate: true }, asOf),
    (async () => {
      try {
        return await getServerAiQuotaAdvisor().listScopes();
      } catch (error) {
        console.warn({
          component: "ai_quota_advisor",
          event: "page_widget_unavailable",
          page: "app/settings/page.tsx",
          message: error instanceof Error ? error.message : "Unknown quota advisor error",
        });
        return null;
      }
    })(),
  ]);
  return <div className="page-stack"><PageHeader eyebrow="Connected configuration" title="Settings" description={`Budget, exchange-rate, and calibrated AI task controls effective at the end of ${selection.current.label}.`} /><SettingsForm budget={budget} exchangeRate={exchangeRate} quotas={quotas} /></div>;
}
