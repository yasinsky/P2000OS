import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ emailId: string; ruleId: string }> },
) {
  const { ruleId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const removed = await repository.deleteSenderLinkRule(ruleId);
  if (!removed) return NextResponse.json({ error: "Rule not found." }, { status: 404 });
  return NextResponse.json({ removed: true });
}
