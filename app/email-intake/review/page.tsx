import type { Metadata } from "next";
import { EmailList } from "../../../components/email-intake-ui";
import { PageHeader, Section } from "../../../components/ui";
import { getEmailIntakeRepository } from "../../../lib/email-intake/repository";

export const metadata: Metadata = { title: "Review Queue · Email Intake" };
export const dynamic = "force-dynamic";

export default async function EmailReviewPage() {
  const repository = getEmailIntakeRepository();
  const [needsReview, failed, quarantined] = await Promise.all([
    repository.listEmails({ status: "needs_review" }),
    repository.listEmails({ status: "failed" }),
    repository.listEmails({ status: "quarantined" }),
  ]);
  return (
    <div className="page-stack email-intake-page">
      <PageHeader eyebrow="Email Intake · Human Review" title="Resolve uncertainty without rewriting history" description="Open a record to inspect candidates, source labels, confidence, the immutable source, and correction history." />
      <div className="email-review-summary"><div><span>{needsReview.length}</span><strong>Parsing reviews</strong></div><div><span>{quarantined.length}</span><strong>Quarantined</strong></div><div><span>{failed.length}</span><strong>Failed processing</strong></div></div>
      <Section title="Uncertain parsing" description="One or more critical fields are below the automatic-selection threshold"><EmailList emails={needsReview} emptyTitle="No parsing reviews" emptyCopy="Uncertain records will appear here without blocking preserved-source access." /></Section>
      <Section title="Quarantine" description="Reserved for unverified senders when automated inbound delivery is enabled"><EmailList emails={quarantined} emptyTitle="No quarantined forwards" emptyCopy="The manual private-workspace path does not create sender-verification decisions." /></Section>
      <Section title="Failed processing" description="Sources remain preserved even when a derived processing step fails"><EmailList emails={failed} emptyTitle="No failed normalized emails" emptyCopy="Preservation-only failures remain in the ingestion ledger and will be surfaced when background recovery is enabled." /></Section>
    </div>
  );
}
