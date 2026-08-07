import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({})) as { action?: string };
  if (body.action === "archive") {
    const ok = await repository.archiveEmail(emailId, true);
    return ok ? NextResponse.json({ status: "archived" }) : NextResponse.json({ error: "Email not found." }, { status: 404 });
  }
  if (body.action === "unarchive") {
    const ok = await repository.archiveEmail(emailId, false);
    return ok ? NextResponse.json({ status: "active" }) : NextResponse.json({ error: "Email not found." }, { status: 404 });
  }
  if (body.action === "delete") {
    const ok = await repository.deleteEmail(emailId);
    return ok ? NextResponse.json({ status: "deleted" }) : NextResponse.json({ error: "Email not found." }, { status: 404 });
  }
  return NextResponse.json({ error: "action must be archive, unarchive, or delete." }, { status: 400 });
}
