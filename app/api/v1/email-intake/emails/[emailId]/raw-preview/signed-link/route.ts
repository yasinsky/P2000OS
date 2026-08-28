import { NextResponse } from "next/server";
import { mintRawPreviewSignedLink, type RawPreviewCandidate } from "@/lib/email-intake/raw-preview-signed-link";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  }

  const response = await mintRawPreviewSignedLink(
    {
      async getAuthenticatedUserId() {
        return user.id;
      },
      async loadCandidate(candidateEmailId): Promise<RawPreviewCandidate | null> {
        const { data: email } = await supabase.from("ei_emails")
          .select("ingestion_id")
          .eq("id", candidateEmailId)
          .eq("user_id", user.id)
          .maybeSingle();
        if (!email) return null;
        const { data: preview } = await supabase.from("ei_raw_email_previews")
          .select("ingestion_id,user_id,status,checksum,storage_bucket,storage_path,byte_size")
          .eq("ingestion_id", email.ingestion_id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (!preview) return null;
        return {
          ingestionId: String(preview.ingestion_id),
          userId: String(preview.user_id),
          status: preview.status as RawPreviewCandidate["status"],
          checksum: preview.checksum,
          storageBucket: String(preview.storage_bucket),
          storagePath: preview.storage_path,
          byteSize: preview.byte_size == null ? null : Number(preview.byte_size),
        };
      },
      async downloadArtifact(storagePath) {
        const { data } = await supabase.storage.from("email-previews").download(storagePath);
        if (!data) return null;
        return new Uint8Array(await data.arrayBuffer());
      },
      async createSignedUrl(storagePath, expiresInSeconds) {
        const { data } = await supabase.storage.from("email-previews").createSignedUrl(storagePath, expiresInSeconds);
        return data?.signedUrl ?? null;
      },
      now: () => new Date(),
    },
    emailId,
  );
  return new NextResponse(response.body, { status: response.status, headers: response.headers });
}
