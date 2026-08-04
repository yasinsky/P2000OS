import type { Metadata } from "next";
import { Badge, PageHeader, Section } from "../../../components/ui";

export const metadata: Metadata = { title: "Release Notes · Email Intake" };

const nextSteps = [
  ["Phase 2 · Reliable ingestion", "Done. The Postmark Inbound Supabase Edge Function validates the official payload, requires RawEmail, preserves MIME and webhook artifacts in private Storage with a checksum on each object, enforces idempotency, quarantines invalid senders, enqueues processing, and a scheduled recovery function requeues or dead-letters stalled jobs."],
  ["Phase 3 · Structured parsing", "Done for the deployed backend. Immediate pg_net dispatch invokes an atomic Edge Function consumer; postal-mime decodes structure and attachments before the shared deterministic forwarded parser runs, exact duplicates are linked, and parser re-runs preserve corrections. Possible-duplicate review and the D1-to-Supabase UI cutover remain separate decisions."],
  ["Phase 4 · Safe previews", "Generate strict sanitized HTML, block tracking and remote assets, add authorized signed links, render the fixed-size PNG record behind an isolated renderer, and persist generation version, checksum, and byte size."],
  ["Phase 5 · Complete review operations", "Add boundary editing, recipient correction, duplicate confirmation/rejection, explicit sender verification, job retry/dead-letter controls, stalled-job recovery, and processing issue codes."],
  ["Phase 6 · Hybrid retrieval", "Create separate subject/body/note search documents, deterministic chunks, provider abstraction, queued embeddings, pgvector exact search, PostgreSQL full-text ranking, reciprocal-rank fusion, metadata filters, evidence excerpts, and similar-email provenance."],
  ["Phase 7 · Organization", "Add sender and organization views, generic-domain safeguards, manual organization merge/correction, collections with CSV/JSON metadata export, user-created themes with explainable suggestions, and filtered timelines."],
  ["Phase 8 · Grounded questions", "Behind a feature flag, retrieve authorized chunks, call a configured answer provider, require email/chunk citations beside every claim, separate user notes from sender language, and state when evidence is insufficient."],
  ["Launch readiness", "Finish Supabase RLS/storage tests, retention and account deletion automation, rate limiting, content/file limits, secret redaction, structured observability, Postmark runbooks, complete fixture coverage, accessibility and browser tests, backup/recovery validation, and a privacy/security review."],
] as const;

export default function EmailIntakeReleaseNotesPage() {
  return (
    <div className="page-stack email-intake-page">
      <PageHeader eyebrow="Email Intake · Release 0.1" title="Source-first foundation" description="Released 3 August 2026 · A usable private-workspace slice with an explicit boundary around integrations that are not yet enabled." />
      <div className="email-release-banner"><Badge tone="positive">Available now</Badge><strong>Manual capture → preservation → deterministic parse → review → keyword retrieval</strong></div>
      <Section title="What is implemented" description="Working behavior in this release">
        <ul className="email-release-list"><li>New PMM OS module, home-page card, module navigation, Inbox, Search, Review, Detail, Settings, and Release Notes routes.</li><li>Empty-by-default production dataset; no sample email, fake metrics, or fabricated processing state.</li><li>Manual private-workspace capture that stores the complete submitted source and SHA-256 checksum before any parsing work.</li><li>Idempotent capture by workspace and source checksum, with deterministic exact-email fingerprinting and duplicate linkage.</li><li>Deterministic Gmail, Apple Mail, Outlook, generic, and selected localized forwarded-header parsing with 0–1 confidence and warnings.</li><li>Separate storage for user note, original message body, participants, parser candidates, processing jobs, and immutable corrections.</li><li>Safe plain-text preview that never renders untrusted email HTML or loads remote email assets.</li><li>Protected source download with private/no-store and nosniff response headers.</li><li>Keyword search across subject, sender, original body, and user note, with a visible match-source label and metadata filters.</li><li>Review queues for uncertain, quarantined, and failed normalized records plus audited correction of subject, sender, and sent date.</li><li>D1 migration, Drizzle schema, parser tests, architecture documentation, setup boundary, security notes, and roadmap.</li></ul>
      </Section>
      <Section title="Release boundary" description="Deliberately not represented as working yet">
        <div className="email-boundary-grid"><div><Badge tone="info">Partially enabled</Badge><h3>External inbound</h3><p>The Postmark inbound Edge Function, verified forwarding addresses, and hashed inbound tokens are live. A production inbound domain/DNS is not yet pointed at it.</p></div><div><Badge tone="info">Partially enabled</Badge><h3>Supabase tenancy</h3><p>Auth, PostgreSQL RLS, private Storage, immediate pg_net processing, and Cron-based stalled-job recovery are live. Signed preview URLs, UI data-source cutover, and account deletion are not enabled yet.</p></div><div><Badge tone="info">Partially enabled</Badge><h3>Derived media</h3><p>MIME attachments are extracted into private Storage with a checksummed RLS ledger and hard size limits. Sanitized HTML artifacts and PNG screenshots remain Phase 4.</p></div><div><Badge tone="warning">Not enabled</Badge><h3>Semantic intelligence</h3><p>Embeddings, hybrid ranking, similar email discovery, themes, organizations, timelines, and grounded answers.</p></div></div>
      </Section>
      <Section title="Full list of next steps" description="Ordered by source preservation, security, recoverability, retrieval, and product expansion">
        <div className="email-roadmap">{nextSteps.map(([title, copy], index) => <article key={title}><span>{String(index + 2).padStart(2, "0")}</span><div><h3>{title}</h3><p>{copy}</p></div></article>)}</div>
      </Section>
      <Section title="Acceptance evidence in this release" description="What can be verified today">
        <div className="email-acceptance-grid"><div><strong>Source preservation</strong><span>Submitted source, bytes, checksum, ingestion ID, and authorized download.</span></div><div><strong>Transparent parsing</strong><span>Candidate values, confidence, source labels, warnings, and missing values.</span></div><div><strong>Manual recoverability</strong><span>Correction writes a new audit record and keeps parser results and raw source.</span></div><div><strong>Retrieval separation</strong><span>Original email and user-note matches remain visibly distinct.</span></div></div>
      </Section>
    </div>
  );
}
