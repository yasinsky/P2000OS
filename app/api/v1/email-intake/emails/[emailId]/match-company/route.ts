import { NextResponse } from "next/server";
import { matchSenderToCompany } from "@/lib/email-intake/company-match";
import { normalizeEmailAddress } from "@/lib/email-intake/parser";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const email = await repository.getEmail(emailId);
  if (!email) return NextResponse.json({ error: "Email not found." }, { status: 404 });

  // Sticky: once a match (or explicit no-match) exists, never silently recompute it.
  if (email.matchedCompany) return NextResponse.json({ matchedCompany: email.matchedCompany });
  if (!email.originalSenderEmail) return NextResponse.json({ matchedCompany: null });

  const senderEmailNormalized = normalizeEmailAddress(email.originalSenderEmail);
  const [companies, patterns] = await Promise.all([
    getCiRepository().listCompanies({ includeArchived: false }),
    repository.listSenderPatternsForSender(senderEmailNormalized),
  ]);
  const match = matchSenderToCompany(
    senderEmailNormalized,
    companies.map((company) => ({ id: company.id, name: company.name, websiteUrl: company.websiteUrl })),
    patterns.map((pattern) => ({ patternType: pattern.patternType })),
  );
  if (!match) return NextResponse.json({ matchedCompany: null });
  await repository.setCompanyMatch(emailId, match);
  return NextResponse.json({
    matchedCompany: { companyId: match.companyId, companyName: match.companyName, confidence: match.confidence, status: "suggested", evidenceId: null },
  });
}
