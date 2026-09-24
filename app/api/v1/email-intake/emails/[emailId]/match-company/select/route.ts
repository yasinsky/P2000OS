import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

// Attaches a company the user picked (from a triage suggestion or the detail
// page) as a *suggestion*. Confirmation stays a separate, explicit step -- that
// is the step that writes evidence into the company's Evidence Library.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({})) as { companyId?: unknown };
  if (typeof body.companyId !== "string" || !body.companyId.trim()) {
    return NextResponse.json({ error: "companyId is required." }, { status: 400 });
  }

  const email = await repository.getEmail(emailId);
  if (!email) return NextResponse.json({ error: "Email not found." }, { status: 404 });
  if (email.matchedCompany?.status === "confirmed") {
    return NextResponse.json({ error: "This email already has a confirmed company." }, { status: 409 });
  }

  const companies = await getCiRepository().listCompanies({ includeArchived: false });
  const company = companies.find((candidate) => candidate.id === body.companyId);
  if (!company) return NextResponse.json({ error: "That company is not tracked in Market Signals." }, { status: 404 });

  await repository.setCompanyMatch(emailId, { companyId: company.id, companyName: company.name, confidence: 1 });
  await repository.recordFeedbackEvent({
    eventType: "field_corrected",
    emailId,
    senderEmailNormalized: email.originalSenderEmail,
    targetRef: "matched_company",
    beforeValue: email.matchedCompany
      ? { companyId: email.matchedCompany.companyId, companyName: email.matchedCompany.companyName }
      : null,
    afterValue: { companyId: company.id, companyName: company.name },
  });
  return NextResponse.json({
    matchedCompany: { companyId: company.id, companyName: company.name, confidence: 1, status: "suggested", evidenceId: null },
  });
}
