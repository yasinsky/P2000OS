import type { Metadata } from "next";
import { Badge, PageHeader, Section } from "../../../../components/ui";

export const metadata: Metadata = { title: "Release Notes · Market Signals" };

export default function CompetitiveIntelligenceReleaseNotesPage() {
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Market Signals · Release notes"
        title="Recent changes"
        description="Updated 31 August 2026 · Only recently verified changes are listed here, not the full module history."
      />
      <div className="release-note-banner"><Badge tone="positive">Available now</Badge><strong>Evidence-first competitor and industry-governance monitoring</strong></div>
      <Section title="Implemented 31 August 2026 · Evidence, review, and brief safeguards" description="Recent reliability fixes keep company intelligence scoped, recoverable, and honest about readiness">
        <ul className="release-note-list"><li><strong>What changed:</strong> exact-hash duplicate links are now company-scoped; company-identity source guardrails accept only verified official or matched social sources; the Evidence Library is grouped by company; and brief generation requires two distinct evidence hashes, one item from the last 90 days, and one completed insight before rendering a completed-looking brief.</li><li><strong>Review recovery:</strong> the sticky task bar deep-links to pending review, marks reviews stale after a configurable 24-hour default, and can discard a review without deleting evidence. A reviewer may explicitly rebase a stale scan onto the latest company version before applying decisions.</li><li><strong>Routing reliability:</strong> Market Signals preserves the bounded OpenAI primary → same-model repair → Anthropic fallback plan, with fallback time reserved before the primary attempt starts.</li><li><strong>Goal and user value:</strong> users avoid cross-company evidence links, can recover safely from abandoned or stale reviews, and never receive a polished brief when the evidence is too sparse or stale.</li><li><strong>Boundary:</strong> these changes are implemented and locally verified at source commit <code>bee0cbb</code>; this entry does not claim a separate deployment.</li></ul>
      </Section>
      <Section title="Deployed 31 August 2026 · Production stability fix" description="A site-wide incident fix that also restored Market Signals uptime">
        <ul className="release-note-list"><li><strong>What changed:</strong> restored a Worker environment binding dropped during unrelated auth work, and made the shared app-shell status lookup fail closed instead of crashing every page render.</li><li><strong>Why it was done:</strong> the missing binding caused a site-wide Cloudflare 1101 error affecting every module, including Market Signals.</li><li><strong>Goal and user value:</strong> Market Signals pages load reliably again.</li></ul>
      </Section>
      <Section title="Deployed 28 August 2026 · Governance separation, source collection changes, company creation" description="Company creation flow fixed after a stale deployment gap">
        <ul className="release-note-list"><li><strong>What changed:</strong> competitor and industry-governance organisations are now tracked as separate categories; ScrapingBee was retired as a collection provider in favor of Firecrawl plus bounded Tavily discovery; the add-company flow gained explicit recognize → confirm → Save/Save &amp; scan steps.</li><li><strong>Why it was done:</strong> a stale production deployment meant the newer company-recognition endpoint did not exist yet, so adding a company failed with a worker exception; redeploying the current build restored it.</li><li><strong>Goal and user value:</strong> adding a company now reliably identifies the official website and logo before anything is saved, and governance sources no longer compete with commercial competitors in the same list.</li></ul>
      </Section>
    </div>
  );
}
