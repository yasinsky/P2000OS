import {
  computeEmailPreviewSourceChecksum,
  createEmailPreviewArtifactPath,
  SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
  SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS,
  sha256Hex,
  type EmailPreviewSource,
} from "../../supabase/functions/_shared/email-preview";

export type PreviewArtifactType = "sanitized_html" | "record_png";

export type PreviewLinkCandidate = {
  emailId: string;
  userId: string;
  source: EmailPreviewSource;
  generationVersion: string;
  generationSourceChecksum: string;
  generationStatus: string;
  artifactType: PreviewArtifactType;
  artifactChecksum: string;
  artifactByteSize: number;
  storageBucket: string;
  storagePath: string;
};

export type PreviewSignedLinkDependencies = {
  getAuthenticatedUserId(): Promise<string | null>;
  loadCandidate(emailId: string, artifactType: PreviewArtifactType): Promise<PreviewLinkCandidate | null>;
  downloadArtifact(storagePath: string): Promise<Uint8Array | null>;
  createSignedUrl(storagePath: string, expiresInSeconds: number): Promise<string | null>;
  now(): Date;
};

function noStoreHeaders(contentType = "application/json") {
  return {
    "Content-Type": contentType,
    "Cache-Control": "private, no-store",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
  };
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), { status, headers: noStoreHeaders() });
}

export function isPreviewArtifactType(value: string): value is PreviewArtifactType {
  return value === "sanitized_html" || value === "record_png";
}

export async function mintPreviewSignedLink(
  dependencies: PreviewSignedLinkDependencies,
  emailId: string,
  requestedArtifactType: string,
) {
  const userId = await dependencies.getAuthenticatedUserId();
  if (!userId) return json({ error: "Unauthorized" }, 401);
  if (!isPreviewArtifactType(requestedArtifactType)) return json({ error: "Not found" }, 404);

  const candidate = await dependencies.loadCandidate(emailId, requestedArtifactType);
  if (!candidate) return json({ error: "Not found" }, 404);
  const currentChecksum = await computeEmailPreviewSourceChecksum(candidate.source);
  const expectedPath = /^[0-9a-f]{64}$/.test(candidate.artifactChecksum)
    ? createEmailPreviewArtifactPath({
      userId,
      emailId,
      sourceContentChecksum: currentChecksum,
      artifactType: requestedArtifactType,
      artifactChecksum: candidate.artifactChecksum,
    })
    : null;
  const validCandidate = candidate.emailId === emailId
    && candidate.userId === userId
    && candidate.generationVersion === SAFE_EMAIL_PREVIEW_GENERATION_VERSION
    && candidate.generationSourceChecksum === currentChecksum
    && candidate.generationStatus === "completed"
    && candidate.artifactType === requestedArtifactType
    && candidate.storageBucket === "email-previews"
    && candidate.storagePath === expectedPath
    && /^[0-9a-f]{64}$/.test(candidate.artifactChecksum)
    && Number.isSafeInteger(candidate.artifactByteSize)
    && candidate.artifactByteSize >= 0;
  if (!validCandidate) return json({ error: "Not found" }, 404);

  const bytes = await dependencies.downloadArtifact(candidate.storagePath);
  if (
    !bytes
    || bytes.byteLength !== candidate.artifactByteSize
    || await sha256Hex(bytes) !== candidate.artifactChecksum
  ) return json({ error: "Not found" }, 404);

  const signedUrl = await dependencies.createSignedUrl(
    candidate.storagePath,
    SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS,
  );
  if (!signedUrl) return json({ error: "Not found" }, 404);
  const expiresAt = new Date(
    dependencies.now().getTime() + SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS * 1000,
  ).toISOString();
  return json({
    url: signedUrl,
    artifactType: candidate.artifactType,
    checksum: candidate.artifactChecksum,
    byteSize: candidate.artifactByteSize,
    generationVersion: candidate.generationVersion,
    expiresAt,
  }, 200);
}
