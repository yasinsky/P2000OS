import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EmailTriageList } from "../../components/email-intake-triage";
import { MetricCard, PageHeader, Section } from "../../components/ui";
import { buildTriageQueue } from "../../lib/email-intake/triage-queue";
import { getSupabaseEmailIntakeRepository } from "../../lib/email-intake/supabase-repository";

export const metadata: Metadata = { title: "Email Intake", description: "Source-first forwarded email capture and retrieval." };
export const dynamic = "force-dynamic";

export default async function EmailIntakePage() {
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) redirect("/email-intake/sign-in");
  const dashboard = await repository.getDashboard();
  const queue = await buildTriageQueue(repository, dashboard.latest);
  return (
    <div className="page-stack email-intake-page">
      <div className="email-roadmap-banner">
        <p><strong>Raw source is authoritative.</strong> Postmark preserves the complete MIME source and checksum before parsing starts; corrections never overwrite it.</p>
        <Link href="/email-intake/release-notes">Release notes &amp; roadmap →</Link>
      </div>
      <PageHeader
        eyebrow="PMM OS · Email Intake"
        title="Turn forwarded emails into traceable evidence"
        description="Preserve the source first, separate your context from sender language, and review every uncertain field before it becomes trusted data."
      />
      <div className="metrics-grid email-metrics">
        <MetricCard label="Preserved emails" value={String(dashboard.total)} delta={<span>{dashboard.processed} ready to use</span>} explanation="Normalized emails linked to a preserved source record. No demonstration records are inserted in production." />
        <MetricCard label="Needs attention" value={String(dashboard.needsReview)} delta={<Link href="/email-intake/review">Open issues</Link>} tone={dashboard.needsReview ? "warning" : undefined} explanation="Emails whose deterministic parsing still needs owner review. Semantic classification is a later evidence-workflow stage." />
        <MetricCard label="User notes" value={String(dashboard.withNotes)} delta={<span>Stored separately from source text</span>} explanation="Forwarding notes are annotations, never merged into the original message body." />
        <MetricCard label="Exact duplicates" value={String(dashboard.duplicates)} delta={<span>Linked, never deleted</span>} explanation="Repeated normalized emails point to an earlier email while every ingestion remains preserved." />
      </div>
      <Section title="Inbox" description="Ranked by what needs you first, with the reasons shown on every row. Copies of the same message collapse under one canonical email." action={<Link className="text-link" href="/email-intake/search">Explore evidence →</Link>}>
        <EmailTriageList rows={queue.rows} emptyTitle="No captured emails yet" emptyCopy="Use manual capture to preserve and parse the first forwarded email." />
      </Section>
      <div className="email-settings-callout">
        <div>
          <strong>Writing to your AI assistant</strong>
          <p>Add a short note above the forwarded message: why it matters, and what it relates to (a campaign, persona, or product). The more context you give it, the better it recognizes patterns over time.</p>
        </div>
        <Link className="button primary" href="/email-intake/settings">View capture address</Link>
      </div>
    </div>
  );
}
