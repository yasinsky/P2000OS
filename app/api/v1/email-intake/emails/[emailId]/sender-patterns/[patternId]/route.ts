import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ emailId: string; patternId: string }> },
) {
  const { patternId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ok = await repository.deleteSenderPattern(patternId);
  return ok ? NextResponse.json({ status: "deleted" }) : NextResponse.json({ error: "Pattern not found." }, { status: 404 });
}
