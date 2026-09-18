import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ emailId: string; linkId: string }> },
) {
  const { emailId, linkId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({})) as { dismissed?: unknown };
  if (typeof body.dismissed !== "boolean") {
    return NextResponse.json({ error: "dismissed must be a boolean." }, { status: 400 });
  }

  const link = await repository.getLinkEvidence(emailId, linkId);
  if (!link) return NextResponse.json({ error: "Link not found." }, { status: 404 });

  await repository.setLinkDismissed(emailId, linkId, body.dismissed);
  return NextResponse.json({ dismissed: body.dismissed });
}
