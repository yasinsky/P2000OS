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
      <Section title="Implemented 31 August 2026 · Clearer diagnostics and provider inventory" description="Repeated faults are grouped without losing their event history">
        <ul className="release-note-list"><li><strong>What changed:</strong> open issues now upsert on a stable fingerprint, preserve occurrence counts and links to every affected usage event, and use the same friendly workflow labels across Cost Lab views. Providers with an active rate stay in the working inventory while retired or unconfigured providers remain available in a separate historical section.</li><li><strong>Why it was done:</strong> repeated failures previously looked like unrelated issues, and inactive provider rows obscured which rates could actually calculate current usage.</li><li><strong>Goal and user value:</strong> operators see one actionable issue with its complete history, can open the exact affected events, and can distinguish usable provider configuration from retained historical attribution.</li><li><strong>Boundary:</strong> the migration and UI are implemented and locally verified; provider-reported and invoice reconciliation are still not implemented, so confirmed cost remains separate from the current estimate.</li></ul>
      </Section>
      <Section title="Deployed 31 August 2026 · Production stability fix" description="A site-wide incident fix that also restored Cost Lab uptime">
        <ul className="release-note-list"><li><strong>What changed:</strong> restored a Worker environment binding dropped during unrelated auth work, and made the shared app-shell status lookup fail closed instead of crashing every page render.</li><li><strong>Why it was done:</strong> the missing binding caused a site-wide Cloudflare 1101 error affecting every module, including AI Cost Lab.</li><li><strong>Goal and user value:</strong> Cost Lab dashboards load reliably again.</li></ul>
      </Section>
      <Section title="Deployed 28 August 2026 · Collection-provider ledger changes" description="Provider usage tracking follows the ComPete collection-provider switch">
        <ul className="release-note-list"><li><strong>What changed:</strong> ScrapingBee usage stopped recording as a Cost Lab provider; Firecrawl (page-transport) and Tavily (discovery search) usage now record page, search, and credit units under their own provider/model rows.</li><li><strong>Why it was done:</strong> ComPete switched its underlying collection providers, and the ledger needed to reflect the tools actually in use.</li><li><strong>Goal and user value:</strong> usage and cost views stay accurate without manually reconciling retired providers. Both providers currently carry a temporary zero monetary valuation until audited rates are configured; usage units remain visible in the meantime.</li></ul>
      </Section>
    </div>
  );
}
