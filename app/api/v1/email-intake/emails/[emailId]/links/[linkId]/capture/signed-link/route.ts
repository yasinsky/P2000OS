import { NextResponse } from "next/server";
import { mintCapturedContentSignedLink, type CapturedContentCandidate } from "@/lib/email-intake/captured-content-signed-link";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ emailId: string; linkId: string }> },
) {
  const { emailId, linkId } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  }

  const response = await mintCapturedContentSignedLink(
    {
      async getAuthenticatedUserId() {
        return user.id;
      },
      async loadCandidate(candidateEmailId, candidateLinkId): Promise<CapturedContentCandidate | null> {
        const { data } = await supabase.from("ei_email_link_evidence")
          .select("user_id,category,stored_content_path")
          .eq("id", candidateLinkId)
          .eq("email_id", candidateEmailId)
          .eq("user_id", user.id)
          .maybeSingle();
        if (!data) return null;
        return {
          userId: String(data.user_id),
          category: String(data.category),
          storedContentPath: data.stored_content_path,
        };
      },
      async createSignedUrl(storagePath, expiresInSeconds) {
        const { data } = await supabase.storage.from("email-link-content").createSignedUrl(storagePath, expiresInSeconds);
        return data?.signedUrl ?? null;
      },
      now: () => new Date(),
    },
    emailId,
    linkId,
  );
  return new NextResponse(response.body, { status: response.status, headers: response.headers });
}
