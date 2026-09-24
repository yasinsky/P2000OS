import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EmailIngestionIssueList, EmailList } from "../../../components/email-intake-ui";
import { EmailTriageList } from "../../../components/email-intake-triage";
import { PageHeader, Section } from "../../../components/ui";
import { buildTriageQueue } from "../../../lib/email-intake/triage-queue";
import { getSupabaseEmailIntakeRepository } from "../../../lib/email-intake/supabase-repository";

export const metadata: Metadata = { title: "Issues · Email Intake" };
export const dynamic = "force-dynamic";

export default async function EmailReviewPage() {
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) redirect("/email-intake/sign-in");
  const [needsReview, failed, quarantined, preservationFailures] = await Promise.all([
    repository.listEmails({ status: "needs_review" }),
    repository.listEmails({ status: "failed" }),
    repository.listIngestionIssues("quarantined"),
    repository.listIngestionIssues("failed"),
  ]);
  const queue = await buildTriageQueue(repository, needsReview);
  return (
    <div className="page-stack email-intake-page">
      <PageHeader eyebrow="Email Intake · Issues" title="Resolve uncertainty without rewriting history" description="Parsing exceptions, quarantined sources, and processing failures stay separate from the evidence workspace and never overwrite preserved source." />
      <div className="email-review-summary"><div><span>{needsReview.length}</span><strong>Parsing reviews</strong></div><div><span>{queue.duplicateCount}</span><strong>Linked copies</strong></div><div><span>{quarantined.length}</span><strong>Quarantined</strong></div><div><span>{failed.length + preservationFailures.length}</span><strong>Failed processing</strong></div></div>
      <Section title="Uncertain parsing" description="Ranked by what needs you first, with the reason for each position and a one-click suggested action. Select rows to act on several at once; every bulk action can be undone.">
        <EmailTriageList
          rows={queue.rows}
          bulkActions
          collapseDuplicates={false}
          emptyTitle="No parsing reviews"
          emptyCopy="Uncertain records will appear here without blocking preserved-source access."
        />
      </Section>
      <Section title="Quarantine" description="Inbound sources held before normalization because the sender policy did not pass"><EmailIngestionIssueList issues={quarantined} emptyTitle="No quarantined forwards" /></Section>
      <Section title="Failed processing" description="Sources remain preserved even when a derived processing step fails"><EmailList emails={failed} emptyTitle="No failed normalized emails" emptyCopy="Any preservation-only failures appear directly below." /><EmailIngestionIssueList issues={preservationFailures} emptyTitle="No preservation-only failures" /></Section>
    </div>
  );
}
