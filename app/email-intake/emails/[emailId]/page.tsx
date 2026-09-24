import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CompanyMatchBanner, EmailCorrectionForm, EmailLifecycleActions, EmailLinkSection } from "../../../../components/email-intake-actions";
import { EmailIntakeReviewTools } from "../../../../components/email-intake-review-tools";
import { Confidence, EmailStatus, formatEmailDate } from "../../../../components/email-intake-ui";
import { Badge, PageHeader, Section } from "../../../../components/ui";
import { getSupabaseEmailIntakeRepository } from "../../../../lib/email-intake/supabase-repository";
import { applyLinkRulesToEvidence, suggestLinkRules } from "../../../../lib/email-intake/sender-profile";
import { taskKindScopeId } from "../../../../lib/ai-routing/quota-advisor";
import { getServerAiQuotaAdvisor } from "../../../../lib/ai-routing/service";

export const metadata: Metadata = { title: "Email Detail · Email Intake" };
export const dynamic = "force-dynamic";

function displayValue(value: unknown) {
  if (value == null || value === "") return "Missing";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

export default async function EmailDetailPage({ params }: { params: Promise<{ emailId: string }> }) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) redirect("/email-intake/sign-in");
  const email = await repository.getEmail(emailId);
  if (!email) notFound();
  const [notes, comments, analyses, chat, linkEvidenceResult, copilotCostAdvice] = await Promise.all([
    repository.listNoteEntries(emailId),
    repository.listBodyComments(emailId),
    repository.listAnalyses(emailId),
    repository.listChatMessages(emailId),
    (async () => {
      try {
        return { links: await repository.listEmailLinkEvidence(emailId), unavailable: false };
      } catch (error) {
        console.warn({
          component: "email_link_evidence",
          event: "page_section_unavailable",
          page: "app/email-intake/emails/[emailId]/page.tsx",
          emailId,
          message: error instanceof Error ? error.message : "Unknown link evidence error",
        });
        return { links: [], unavailable: true };
      }
    })(),
    (async () => {
      try {
        return await getServerAiQuotaAdvisor().getActionCostAdvice({
            scopeType: "task_kind",
            scopeId: taskKindScopeId("email-intake", "reasoning"),
            moduleId: "email-intake",
            taskKind: "reasoning",
            ceilingUsd: 0.05,
          });
      } catch (error) {
        console.warn({
          component: "ai_quota_advisor",
          event: "page_widget_unavailable",
          page: "app/email-intake/emails/[emailId]/page.tsx",
          message: error instanceof Error ? error.message : "Unknown quota advisor error",
        });
        return null;
      }
    })(),
  ]);
  // Confirmed rules are applied as a presentation overlay, never as a silent
  // write: the stored evidence is untouched, every affected link says which
  // rule hid it, and an explicit restore of that link always wins.
  const learning = await (async () => {
    const sender = email.originalSenderEmail;
    if (!sender || linkEvidenceResult.unavailable) {
      return { links: linkEvidenceResult.links.map((link) => ({ ...link, learnedRule: null })), rules: [], suggestions: [] };
    }
    try {
      const [rules, events, emailEvents] = await Promise.all([
        repository.listSenderLinkRules(sender),
        repository.listFeedbackEventsForSender(sender),
        repository.listFeedbackEventsForEmail(emailId),
      ]);
      const restoredLinkIds = emailEvents
        .filter((event) => event.eventType === "link_restored")
        .map((event) => (event.afterValue as { linkId?: string } | null)?.linkId)
        .filter((linkId): linkId is string => Boolean(linkId));
      return {
        links: applyLinkRulesToEvidence({ links: linkEvidenceResult.links, rules, restoredLinkIds }),
        rules,
        suggestions: suggestLinkRules({ senderEmailNormalized: sender, events, existingRules: rules }),
      };
    } catch (error) {
      console.warn({
        component: "email_link_learning",
        event: "page_section_degraded",
        page: "app/email-intake/emails/[emailId]/page.tsx",
        emailId,
        message: error instanceof Error ? error.message : "Unknown link learning error",
      });
      return { links: linkEvidenceResult.links.map((link) => ({ ...link, learnedRule: null })), rules: [], suggestions: [] };
    }
  })();
  return (
    <div className="page-stack email-intake-page">
      <div className="back-row"><Link href="/email-intake">← Email Intake</Link></div>
      <PageHeader
        eyebrow="Preserved email"
        title={email.subject || "Untitled forwarded email"}
        description={`${email.originalSenderName || email.originalSenderEmail || "Sender not identified"} · ${formatEmailDate(email.sentAt)}`}
        actions={<><a className="button secondary" href={`/api/v1/email-intake/emails/${email.id}/source`} target="_blank" rel="noreferrer">Download .eml</a><EmailLifecycleActions emailId={email.id} archived={Boolean(email.archivedAt)} /></>}
      />
      <div className="email-detail-status"><EmailStatus status={email.parsingStatus} /><Confidence value={email.overallConfidence} />{email.duplicateOfEmailId ? <Link href={`/email-intake/emails/${email.duplicateOfEmailId}`}>Exact duplicate source →</Link> : null}{email.archivedAt ? <Badge tone="warning">Archived</Badge> : null}</div>
      <CompanyMatchBanner emailId={email.id} initialMatch={email.matchedCompany} />
      <EmailLinkSection
        emailId={email.id}
        initialLinks={learning.links}
        linksUnavailable={linkEvidenceResult.unavailable}
        senderLinkRules={learning.rules}
        initialSuggestions={learning.suggestions}
      />
      <EmailIntakeReviewTools
        emailId={email.id}
        subject={email.subject || "Missing"}
        sender={email.originalSenderName || email.originalSenderEmail || "Missing"}
        sentDisplay={formatEmailDate(email.sentAt)}
        bodyText={email.bodyText || "Original body not identified."}
        initialNotes={notes}
        initialComments={comments}
        initialAnalyses={analyses}
        initialChat={chat}
        initialSenderPatterns={email.senderPatterns}
        copilotCostAdvice={copilotCostAdvice}
      />
      <details className="email-provenance-drawer">
        <summary><span>Provenance &amp; processing</span><small>Parser candidates, immutable IDs, jobs, and correction history</small></summary>
        <div className="email-provenance-content">
          <div className="email-detail-grid">
            <Section title="Field provenance" description="Selected parser candidates and confidence">
              <div className="email-candidate-list">
                {email.candidates.map((candidate) => <div key={candidate.id}><span><strong>{candidate.fieldName.replaceAll("_", " ")}</strong><small>{candidate.source.replaceAll("_", " ")}</small></span><span className="email-candidate-value">{displayValue(candidate.value)}</span><Badge tone={candidate.confidence >= .9 ? "positive" : candidate.confidence >= .7 ? "info" : "warning"}>{Math.round(candidate.confidence * 100)}%</Badge></div>)}
              </div>
            </Section>
            <Section title="Source traceability" description="Every derivative points to its preserved input">
              <dl className="email-trace-list"><div><dt>Email ID</dt><dd>{email.id}</dd></div><div><dt>Ingestion ID</dt><dd>{email.ingestionId}</dd></div><div><dt>Capture path</dt><dd>{email.sourceType.replaceAll("_", " ")}</dd></div><div><dt>Forwarded by</dt><dd>{email.forwardingSender}</dd></div><div><dt>Source checksum</dt><dd><code>{email.sourceChecksum}</code></dd></div><div><dt>Source bytes</dt><dd>{email.sourceBytes.toLocaleString()}</dd></div></dl>
            </Section>
          </div>
          <Section title="Processing history" description="Durable ledger for completed and failed derived work">
            <div className="email-job-list">{email.jobs.map((job) => <div key={job.id}><span className={job.status === "completed" ? "email-job-dot" : "email-job-dot email-job-dot--warning"} /><span><strong>{job.jobType.replaceAll("_", " ")}</strong><small>{job.failureMessage || `${job.attempts} attempt${job.attempts === 1 ? "" : "s"}`}</small></span><Badge tone={job.status === "completed" ? "positive" : "warning"}>{job.status}</Badge></div>)}</div>
          </Section>
          <div className="email-detail-grid">
            <Section title="Manual correction" description="Creates a new immutable correction record; the preserved source never changes" className="email-correction-panel">
              <EmailCorrectionForm emailId={email.id} defaults={{ subject: email.subject ?? "", sender: email.originalSenderEmail ?? "", sentAt: email.sentAt ?? "" }} />
            </Section>
            <Section title="Correction history" description="Parser results remain recoverable after edits">
              {email.corrections.length ? <div className="email-correction-history">{email.corrections.map((correction) => <div key={correction.id}><span><strong>{correction.fieldName.replaceAll("_", " ")}</strong><time>{formatEmailDate(correction.createdAt)}</time></span><p><del>{displayValue(correction.oldValue)}</del><span aria-hidden="true">→</span><ins>{displayValue(correction.newValue)}</ins></p>{correction.reason ? <small>{correction.reason}</small> : null}</div>)}</div> : <div className="empty-state"><strong>No corrections</strong><p>The parser output is still the selected derived value.</p></div>}
            </Section>
          </div>
        </div>
      </details>
    </div>
  );
}
