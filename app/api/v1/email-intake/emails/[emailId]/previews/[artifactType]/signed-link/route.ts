import { mintPreviewSignedLink, type PreviewArtifactType } from "@/lib/email-intake/preview-signed-link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type EmailResult = {
  id: string;
  user_id: string;
  ingestion_id: string;
  original_sender_name: string | null;
  original_sender_email_raw: string | null;
  subject_raw: string | null;
  sent_at: string | null;
  body_text: string | null;
};

type GenerationResult = {
  id: string;
  generation_version: string;
  source_content_checksum: string;
  status: string;
};

type ArtifactResult = {
  artifact_type: PreviewArtifactType;
  checksum: string;
  byte_size: number;
  storage_bucket: string;
  storage_path: string;
};

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ emailId: string; artifactType: string }> },
) {
  const { emailId, artifactType } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, {
      status: 401,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const { data: ownedEmail } = await supabase.from("ei_emails")
    .select("id")
    .eq("id", emailId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!ownedEmail) {
    return NextResponse.json({ error: "Not found" }, {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const { data: latestGenerations } = await supabase.from("ei_preview_generations")
    .select("status,failure_message_safe,created_at")
    .eq("email_id", emailId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1);
  const latestGeneration = (latestGenerations as Array<{
    status: string;
    failure_message_safe: string | null;
  }> | null)?.[0];
  if (!latestGeneration || latestGeneration.status !== "completed") {
    const { data: latestJobs } = await supabase.from("ei_processing_jobs")
      .select("status,failure_message_safe")
      .eq("email_id", emailId)
      .eq("user_id", user.id)
      .eq("job_type", "generate_email_preview")
      .order("created_at", { ascending: false })
      .limit(1);
    const latestJob = (latestJobs as Array<{ status: string; failure_message_safe: string | null }> | null)?.[0];
    const rawStatus = latestGeneration?.status ?? latestJob?.status ?? "not_started";
    const previewStatus = ["queued", "processing", "partial"].includes(rawStatus) ? "processing" : rawStatus;
    return NextResponse.json({
      error: previewStatus === "processing" ? "Screenshot is still processing." : "Screenshot is not available.",
      previewStatus,
      message: latestGeneration?.failure_message_safe ?? latestJob?.failure_message_safe ?? null,
    }, {
      status: previewStatus === "processing" ? 409 : 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  return mintPreviewSignedLink({
    async getAuthenticatedUserId() {
      return user.id;
    },
    async loadCandidate(candidateEmailId, candidateArtifactType) {
      const { data: email, error: emailError } = await supabase.from("ei_emails")
        .select("id,user_id,ingestion_id,original_sender_name,original_sender_email_raw,subject_raw,sent_at,body_text")
        .eq("id", candidateEmailId)
        .maybeSingle<EmailResult>();
      if (emailError || !email) return null;
      const { data: ingestion, error: ingestionError } = await supabase.from("ei_ingestions")
        .select("source_checksum")
        .eq("id", email.ingestion_id)
        .maybeSingle<{ source_checksum: string }>();
      if (ingestionError || !ingestion) return null;
      const { data: generations, error: generationError } = await supabase.from("ei_preview_generations")
        .select("id,generation_version,source_content_checksum,status")
        .eq("email_id", email.id)
        .eq("status", "completed")
        .order("completed_at", { ascending: false })
        .limit(1);
      const generation = (generations as GenerationResult[] | null)?.[0];
      if (generationError || !generation) return null;
      const { data: artifact, error: artifactError } = await supabase.from("ei_preview_artifacts")
        .select("artifact_type,checksum,byte_size,storage_bucket,storage_path")
        .eq("preview_generation_id", generation.id)
        .eq("email_id", email.id)
        .eq("artifact_type", candidateArtifactType)
        .maybeSingle<ArtifactResult>();
      if (artifactError || !artifact) return null;
      return {
        emailId: email.id,
        userId: email.user_id,
        source: {
          sourceChecksum: ingestion.source_checksum,
          senderName: email.original_sender_name,
          senderAddress: email.original_sender_email_raw,
          subject: email.subject_raw,
          sentAt: email.sent_at,
          bodyText: email.body_text,
        },
        generationVersion: generation.generation_version,
        generationSourceChecksum: generation.source_content_checksum,
        generationStatus: generation.status,
        artifactType: artifact.artifact_type,
        artifactChecksum: artifact.checksum,
        artifactByteSize: Number(artifact.byte_size),
        storageBucket: artifact.storage_bucket,
        storagePath: artifact.storage_path,
      };
    },
    async downloadArtifact(storagePath) {
      const { data, error } = await supabase.storage.from("email-previews").download(storagePath);
      return error || !data ? null : new Uint8Array(await data.arrayBuffer());
    },
    async createSignedUrl(storagePath, expiresInSeconds) {
      const { data, error } = await supabase.storage.from("email-previews")
        .createSignedUrl(storagePath, expiresInSeconds);
      return error ? null : data.signedUrl;
    },
    now: () => new Date(),
  }, emailId, artifactType);
}
