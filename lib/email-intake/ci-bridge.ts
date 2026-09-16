import type { EmailIntakeAnalysis, EmailIntakeDetail } from "./types";

export function latestCompletedAnalysis(analyses: EmailIntakeAnalysis[]) {
  return analyses
    .filter((analysis) => analysis.status === "completed" && analysis.output)
    .sort((a, b) => b.version - a.version)[0] ?? null;
}

/**
 * Projects an email's rich AI analysis into competitive-intelligence evidence.
 * Returns null when no completed analysis exists, so callers keep their existing
 * plain-text capture as the fallback.
 */
export async function captureEmailEvidenceForCompany(input: {
  email: Pick<EmailIntakeDetail, "id" | "subject" | "sentAt" | "originalSenderName" | "originalSenderEmail">;
  companyId: string;
  analyses: EmailIntakeAnalysis[];
}) {
  const analysis = latestCompletedAnalysis(input.analyses);
  if (!analysis?.output) return null;
  const { getCompetitiveIntelligenceService } = await import(
    "../competitive-intelligence/service"
  );
  return getCompetitiveIntelligenceService().captureEmailIntelligence({
    companyId: input.companyId,
    emailId: input.email.id,
    analysisId: analysis.id,
    subject: input.email.subject || "Forwarded email",
    author: input.email.originalSenderName || input.email.originalSenderEmail || null,
    publishedAt: input.email.sentAt,
    analysis: analysis.output,
  });
}
