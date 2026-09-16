import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { getCompetitiveIntelligenceService } from "@/lib/competitive-intelligence/service";
import { selectCompletedAnalysisOutput } from "@/lib/email-intake/ci-projection";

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
    return NextResponse.json({ status: "dismissed" });
  }

  const completedAnalysisOutput = selectCompletedAnalysisOutput(
    await repository.listAnalyses(emailId),
  );
  const ciService = getCompetitiveIntelligenceService();
  const { evidenceId } = completedAnalysisOutput
    ? await ciService.captureEmailIntelligence({
        companyId: email.matchedCompany.companyId,
        subject: email.subject || "Forwarded email",
        originalSenderName: email.originalSenderName,
        originalSenderEmail: email.originalSenderEmail,
        publishedAt: email.sentAt,
        analysis: completedAnalysisOutput,
      })
    : await ciService.capturePlainText({
        companyId: email.matchedCompany.companyId,
        title: email.subject || "Forwarded email",
        content: email.bodyText || "",
        author: email.originalSenderName || email.originalSenderEmail || undefined,
      });
  await repository.decideCompanyMatch(emailId, "confirmed", evidenceId);
  return NextResponse.json({ status: "confirmed", evidenceId });
}
