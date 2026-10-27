import type { Metadata } from "next";
import { Badge, PageHeader, Section } from "../../../../components/ui";

export const metadata: Metadata = { title: "Release Notes · Market Signals" };

export default function CompetitiveIntelligenceReleaseNotesPage() {
  return (
    <div className="page-stack ci-page">
      <PageHeader
        eyebrow="Market Signals · Release notes"
        title="Recent changes"
        description="Updated 26 October 2026 · Current source changes and dated historical releases. Local verification does not imply a production deployment."
      />
      <div className="release-note-banner"><Badge tone="info">Locally verified</Badge><strong>Dataset → Exploration → review → Context</strong></div>
      <Section title="Implemented locally · UI/UX audit A01–A14" description="A connected evidence-to-context workflow with explicit review, coverage and recovery">
        <ul className="release-note-list">
          <li><strong>What changed:</strong> Dataset holds Files, Companies, Sources, Personas and Regulators. Company selection uses All/subset/Reset to all; Competitors-only and aggregate market-dossier export are removed. Individual company and stakeholder outputs remain.</li>
          <li><strong>Preparation and reading:</strong> capture/import is previewed before confirmation; manual review does not call AI. Optional title assistance, cited reading, public gap search and Timeline extraction disclose separate actions and inputs. Search leads are not evidence until reviewed capture; events remain candidates until accepted.</li>
          <li><strong>Connected context:</strong> regulatory sources link to Statements, accepted Signals and Timeline events with separate market-context visibility. Readiness gaps and exact review/recovery destinations stay actionable. Positioning uses confirmed axis reset, scoped scoring, numeric controls and stale-write guards.</li>
          <li><strong>Maintainability and access:</strong> personas support corrections/archive/restore, separate decision/validation work and an inspectable journey/content-stage crosswalk. Files supports narrow layouts and keyboard preview/return; daily spend has a full dated values table.</li>
          <li><strong>Dashboard truth:</strong> workflow costs identify company/action/time with IDs in details. Spend/routing use their selected UTC period; quotas are current rolling-window state. Operations declares bounded all-date coverage; policy review is the latest 5,000 decisions, not lifetime totals. Successful-event cost is not completed-operation cost.</li>
          <li><strong>Why and goal:</strong> remove broken handoffs and misleading states so users can follow preserved sources into reviewed knowledge, understand what was read/loaded and recover without losing saved meaning.</li>
          <li><strong>Boundary:</strong> all fourteen actions are implemented in source. Final A14 connected tests passed 86/86 and the production build passed; TypeScript retains six known baseline test diagnostics. Existing migration prerequisites still apply, including A09/A10 D1 and A12 Supabase changes. No new deployment or Notion publication is asserted.</li>
        </ul>
      </Section>
      <details>
      <summary className="cursor-pointer">Historical Market Signals releases</summary>
      <p>These entries retain their original dates and deployment evidence. Earlier navigation descriptions do not override the current source workflow above.</p>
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
      </details>
    </div>
  );
}
