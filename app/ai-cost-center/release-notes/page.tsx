import type { Metadata } from "next";
import { Badge, PageHeader, Section } from "../../../components/ui";

export const metadata: Metadata = { title: "Release Notes · AI Cost Lab" };

export default function AiCostLabReleaseNotesPage() {
  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="AI Cost Lab · Release notes"
        title="Recent changes"
        description="Updated 31 August 2026 · Only recently verified changes are listed here, not the full module history."
      />
      <div className="release-note-banner"><Badge tone="positive">Available now</Badge><strong>Every provider, model, and tool call recorded in one ledger</strong></div>
      <Section title="Deployed 31 August 2026 · Production stability fix" description="A site-wide incident fix that also restored Cost Lab uptime">
        <ul className="release-note-list"><li><strong>What changed:</strong> restored a Worker environment binding dropped during unrelated auth work, and made the shared app-shell status lookup fail closed instead of crashing every page's render.</li><li><strong>Why it was done:</strong> the missing binding caused a site-wide Cloudflare 1101 error affecting every module, including AI Cost Lab.</li><li><strong>Goal and user value:</strong> Cost Lab dashboards load reliably again.</li></ul>
      </Section>
      <Section title="Deployed 28 August 2026 · Collection-provider ledger changes" description="Provider usage tracking follows the ComPete collection-provider switch">
        <ul className="release-note-list"><li><strong>What changed:</strong> ScrapingBee usage stopped recording as a Cost Lab provider; Firecrawl (page-transport) and Tavily (discovery search) usage now record page, search, and credit units under their own provider/model rows.</li><li><strong>Why it was done:</strong> ComPete switched its underlying collection providers, and the ledger needed to reflect the tools actually in use.</li><li><strong>Goal and user value:</strong> usage and cost views stay accurate without manually reconciling retired providers. Both providers currently carry a temporary zero monetary valuation until audited rates are configured; usage units remain visible in the meantime.</li></ul>
      </Section>
    </div>
  );
}
