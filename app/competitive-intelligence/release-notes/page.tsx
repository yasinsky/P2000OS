import type { Metadata } from "next";
import { Badge, PageHeader, Section } from "../../../components/ui";

export const metadata: Metadata = { title: "Release Notes · ComPete" };

export default function CompetitiveIntelligenceReleaseNotesPage() {
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="ComPete · Release notes"
        title="Recent changes"
        description="Updated 31 August 2026 · Only recently verified changes are listed here, not the full module history."
      />
      <div className="release-note-banner"><Badge tone="positive">Available now</Badge><strong>Evidence-first competitor and industry-governance monitoring</strong></div>
      <Section title="Deployed 31 August 2026 · Production stability fix" description="A site-wide incident fix that also restored ComPete uptime">
        <ul className="release-note-list"><li><strong>What changed:</strong> restored a Worker environment binding dropped during unrelated auth work, and made the shared app-shell status lookup fail closed instead of crashing every page's render.</li><li><strong>Why it was done:</strong> the missing binding caused a site-wide Cloudflare 1101 error affecting every module, including ComPete.</li><li><strong>Goal and user value:</strong> ComPete pages load reliably again.</li></ul>
      </Section>
      <Section title="Deployed 28 August 2026 · Governance separation, source collection changes, company creation" description="Company creation flow fixed after a stale deployment gap">
        <ul className="release-note-list"><li><strong>What changed:</strong> competitor and industry-governance organisations are now tracked as separate categories; ScrapingBee was retired as a collection provider in favor of Firecrawl plus bounded Tavily discovery; the add-company flow gained explicit recognize → confirm → Save/Save &amp; scan steps.</li><li><strong>Why it was done:</strong> a stale production deployment meant the newer company-recognition endpoint did not exist yet, so adding a company failed with a worker exception; redeploying the current build restored it.</li><li><strong>Goal and user value:</strong> adding a company now reliably identifies the official website and logo before anything is saved, and governance sources no longer compete with commercial competitors in the same list.</li></ul>
      </Section>
    </div>
  );
}
