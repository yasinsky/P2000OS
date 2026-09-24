import { NextResponse } from "next/server";
import { matchSenderToCompany } from "@/lib/email-intake/company-match";
import { confirmCompanyMatch } from "@/lib/email-intake/company-confirmation";
import { normalizeEmailAddress } from "@/lib/email-intake/parser";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

const ACTIONS = ["confirm_matches", "archive", "unarchive", "revert_matches"] as const;
type BulkAction = (typeof ACTIONS)[number];

const MAX_SELECTION = 50;

type BulkOutcome = { emailId: string; ok: boolean; error?: string };

function isBulkAction(value: unknown): value is BulkAction {
  return typeof value === "string" && (ACTIONS as readonly string[]).includes(value);
}

// Bulk triage. Every action is the inverse of another one in this list, so the
// response can hand the client an exact undo instruction instead of the client
// guessing at one. Nothing here deletes a record.
export async function POST(request: Request) {
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({})) as { action?: unknown; emailIds?: unknown };
  if (!isBulkAction(body.action)) {
    return NextResponse.json({ error: `action must be one of ${ACTIONS.join(", ")}.` }, { status: 400 });
  }
  const emailIds = Array.isArray(body.emailIds)
    ? [...new Set(body.emailIds.filter((id): id is string => typeof id === "string" && id.length > 0))]
    : [];
  if (!emailIds.length) return NextResponse.json({ error: "Select at least one email." }, { status: 400 });
  if (emailIds.length > MAX_SELECTION) {
    return NextResponse.json({ error: `Select at most ${MAX_SELECTION} emails at a time.` }, { status: 400 });
  }

  const action = body.action;
  const results: BulkOutcome[] = [];
  const succeeded: string[] = [];

  const companies = action === "confirm_matches"
    ? await getCiRepository().listCompanies({ includeArchived: false })
    : [];

  for (const emailId of emailIds) {
    try {
      const outcome = await applyBulkAction(repository, action, emailId, companies);
      results.push(outcome);
      if (outcome.ok) succeeded.push(emailId);
    } catch (error) {
      console.error("Email Intake bulk triage action failed", { action, emailId });
      results.push({
        emailId,
        ok: false,
        error: error instanceof Error ? error.message : "The action could not be completed.",
      });
    }
  }

  const undoAction: Record<BulkAction, BulkAction | null> = {
    confirm_matches: "revert_matches",
    archive: "unarchive",
    unarchive: "archive",
    revert_matches: null,
  };
  const undo = undoAction[action] && succeeded.length
    ? { action: undoAction[action], emailIds: succeeded }
    : null;

  return NextResponse.json({
    applied: succeeded.length,
    failed: results.length - succeeded.length,
    results,
    undo,
  });
}

async function applyBulkAction(
  repository: Awaited<ReturnType<typeof getSupabaseEmailIntakeRepository>>,
  action: BulkAction,
  emailId: string,
  companies: Array<{ id: string; name: string; websiteUrl: string | null }>,
): Promise<BulkOutcome> {
  if (action === "archive" || action === "unarchive") {
    const changed = await repository.archiveEmail(emailId, action === "archive");
    return changed ? { emailId, ok: true } : { emailId, ok: false, error: "Email not found." };
  }

  const email = await repository.getEmail(emailId);
  if (!email) return { emailId, ok: false, error: "Email not found." };

  if (action === "revert_matches") {
    if (!email.matchedCompany) return { emailId, ok: false, error: "No company match to revert." };
    // The captured evidence stays in the company's Evidence Library; only the
    // email's decision returns to "suggested" so it re-enters the queue.
    await repository.decideCompanyMatch(emailId, "suggested", null);
    return { emailId, ok: true };
  }

  if (email.matchedCompany?.status === "confirmed") return { emailId, ok: true };

  if (!email.matchedCompany) {
    if (!email.originalSenderEmail) {
      return { emailId, ok: false, error: "No sender to recognize a company from." };
    }
    const senderEmailNormalized = normalizeEmailAddress(email.originalSenderEmail);
    const patterns = await repository.listSenderPatternsForSender(senderEmailNormalized);
    const match = matchSenderToCompany(
      senderEmailNormalized,
      companies.map((company) => ({ id: company.id, name: company.name, websiteUrl: company.websiteUrl })),
      patterns.map((pattern) => ({ patternType: pattern.patternType })),
    );
    if (!match) return { emailId, ok: false, error: "No tracked company matches this sender." };
    await repository.setCompanyMatch(emailId, match);
  }

  const refreshed = await repository.getEmail(emailId);
  if (!refreshed) return { emailId, ok: false, error: "Email not found." };
  const result = await confirmCompanyMatch(repository, refreshed, companies);
  return result.status === "confirmed"
    ? { emailId, ok: true }
    : { emailId, ok: false, error: result.message };
}
