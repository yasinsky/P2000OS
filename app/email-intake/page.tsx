import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EmailList } from "../../components/email-intake-ui";
import { MetricCard, PageHeader, Section } from "../../components/ui";
import { getSupabaseEmailIntakeRepository } from "../../lib/email-intake/supabase-repository";

export const metadata: Metadata = { title: "Email Intake", description: "Source-first forwarded email capture and retrieval." };
export const dynamic = "force-dynamic";

export default async function EmailIntakePage() {
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) redirect("/email-intake/sign-in");
  const dashboard = await repository.getDashboard();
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
        actions={<><Link className="button secondary" href="/email-intake/search">Search email</Link><Link className="button primary" href="#capture">Capture forward</Link></>}
      />
      <div className="metrics-grid email-metrics">
        <MetricCard label="Preserved emails" value={String(dashboard.total)} delta={<span>{dashboard.processed} ready to use</span>} explanation="Normalized emails linked to a preserved source record. No demonstration records are inserted in production." />
        <MetricCard label="Needs review" value={String(dashboard.needsReview)} delta={<Link href="/email-intake/review">Open review queue</Link>} tone={dashboard.needsReview ? "warning" : undefined} explanation="Emails whose deterministic parser confidence is below the automatic-selection threshold." />
        <MetricCard label="User notes" value={String(dashboard.withNotes)} delta={<span>Stored separately from source text</span>} explanation="Forwarding notes are annotations, never merged into the original message body." />
        <MetricCard label="Exact duplicates" value={String(dashboard.duplicates)} delta={<span>Linked, never deleted</span>} explanation="Repeated normalized emails point to an earlier email while every ingestion remains preserved." />
      </div>
      <Section title="Inbox" description="Newest preserved forwards and their current parsing state" action={<Link className="text-link" href="/email-intake/search">Search all →</Link>}>
        <EmailList emails={dashboard.latest} />
      </Section>
      <Section title="Forward into Email Intake" description="Postmark preserves the original source before the parsing and preview jobs begin" className="email-capture-panel">
        <div id="capture" className="email-settings-callout">
          <div><strong>Use your personal capture address</strong><p>Forward or CC an email from an allowed address. New records appear here as soon as processing completes.</p></div>
          <Link className="button primary" href="/email-intake/settings">View capture address</Link>
        </div>
      </Section>
    </div>
  );
}
