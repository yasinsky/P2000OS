import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { selectCompletedAnalysis } from "@/lib/email-intake/ci-projection";
import { resolveStoredCompanyMatch } from "@/lib/email-intake/company-match";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({})) as { decision?: string };
  if (body.decision !== "confirm" && body.decision !== "dismiss") {
    return NextResponse.json({ error: "decision must be confirm or dismiss." }, { status: 400 });
  }
  const email = await repository.getEmail(emailId);
  if (!email) return NextResponse.json({ error: "Email not found." }, { status: 404 });
  if (!email.matchedCompany) return NextResponse.json({ error: "No company match to decide on." }, { status: 409 });

  if (body.decision === "dismiss") {
    await repository.decideCompanyMatch(emailId, "dismissed");
    await repository.recordFeedbackEvent({
      eventType: "match_rejected",
      emailId,
      senderEmailNormalized: email.originalSenderEmail,
      targetRef: "matched_company",
      beforeValue: { companyId: email.matchedCompany.companyId, companyName: email.matchedCompany.companyName },
      afterValue: null,
    });
    return NextResponse.json({ status: "dismissed" });
  }

  try {
    const companies = await getCiRepository().listCompanies({ includeArchived: false });
    const companyTarget = resolveStoredCompanyMatch(
      email.matchedCompany,
      companies,
      email.originalSenderEmail,
    );
    if (!companyTarget) {
      return NextResponse.json({
        error: `The saved ${email.matchedCompany.companyName} match no longer maps to one active Market Signals company. Re-run company recognition before confirming it.`,
        code: "COMPANY_MATCH_STALE",
      }, { status: 409 });
    }
    if (companyTarget.companyId !== email.matchedCompany.companyId
      || companyTarget.companyName !== email.matchedCompany.companyName) {
      await repository.setCompanyMatch(emailId, companyTarget);
    }

    const completedAnalysis = selectCompletedAnalysis(
      await repository.listAnalyses(emailId, { completedOnly: true }),
    );
    const ciService = getCompetitiveIntelligenceService();
    const { evidenceId } = completedAnalysis?.output
      ? await ciService.captureEmailIntelligence({
          companyId: companyTarget.companyId,
          emailId,
          analysisId: completedAnalysis.id,
          subject: email.subject || "Forwarded email",
          originalSenderName: email.originalSenderName,
          originalSenderEmail: email.originalSenderEmail,
          publishedAt: email.sentAt,
          analysis: completedAnalysis.output,
        })
      : await ciService.capturePlainText({
          companyId: companyTarget.companyId,
          title: email.subject || "Forwarded email",
          content: email.bodyText || "",
          author: email.originalSenderName || email.originalSenderEmail || undefined,
          emailId,
        });
    await repository.decideCompanyMatch(emailId, "confirmed", evidenceId);
    await repository.recordFeedbackEvent({
      eventType: "match_confirmed",
      emailId,
      senderEmailNormalized: email.originalSenderEmail,
      targetRef: "matched_company",
      beforeValue: null,
      afterValue: { companyId: companyTarget.companyId, companyName: companyTarget.companyName },
    });
    return NextResponse.json({ status: "confirmed", evidenceId, enriched: Boolean(completedAnalysis?.output) });
  } catch (error) {
    console.error("Email Intake company confirmation failed", {
      emailId,
      code: error instanceof CiValidationError ? error.code : "UNKNOWN",
    });
    if (error instanceof CiValidationError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "The company match could not be added as evidence." }, { status: 500 });
  }
}
