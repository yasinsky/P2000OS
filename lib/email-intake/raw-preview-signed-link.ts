import { sha256Hex, SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS } from "../../supabase/functions/_shared/email-preview";

export type RawPreviewCandidate = {
  ingestionId: string;
  userId: string;
  status: "completed" | "failed";
  checksum: string | null;
  storageBucket: string;
  storagePath: string | null;
  byteSize: number | null;
};

export type RawPreviewSignedLinkDependencies = {
  getAuthenticatedUserId(): Promise<string | null>;
  loadCandidate(emailId: string): Promise<RawPreviewCandidate | null>;
  downloadArtifact(storagePath: string): Promise<Uint8Array | null>;
  createSignedUrl(storagePath: string, expiresInSeconds: number): Promise<string | null>;
  now(): Date;
};

function noStoreHeaders() {
  return {
    "Content-Type": "application/json",
    "Cache-Control": "private, no-store",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
  };
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), { status, headers: noStoreHeaders() });
}

export async function mintRawPreviewSignedLink(
  dependencies: RawPreviewSignedLinkDependencies,
  emailId: string,
) {
  const userId = await dependencies.getAuthenticatedUserId();
  if (!userId) return json({ error: "Unauthorized" }, 401);

  const candidate = await dependencies.loadCandidate(emailId);
  if (!candidate || candidate.userId !== userId) return json({ error: "Not found" }, 404);
  if (candidate.status !== "completed") {
    return json({ error: "As-received screenshot is not available.", previewStatus: candidate.status }, 404);
  }
  const validCandidate = candidate.storageBucket === "email-previews"
    && typeof candidate.storagePath === "string"
    && typeof candidate.checksum === "string"
    && /^[0-9a-f]{64}$/.test(candidate.checksum)
    && Number.isSafeInteger(candidate.byteSize)
    && (candidate.byteSize ?? -1) >= 0;
  if (!validCandidate) return json({ error: "Not found" }, 404);

  const bytes = await dependencies.downloadArtifact(candidate.storagePath!);
  if (
    !bytes
    || bytes.byteLength !== candidate.byteSize
    || await sha256Hex(bytes) !== candidate.checksum
  ) return json({ error: "Not found" }, 404);

  const signedUrl = await dependencies.createSignedUrl(candidate.storagePath!, SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS);
  if (!signedUrl) return json({ error: "Not found" }, 404);
  const expiresAt = new Date(
    dependencies.now().getTime() + SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS * 1000,
  ).toISOString();
  return json({ url: signedUrl, checksum: candidate.checksum, byteSize: candidate.byteSize, expiresAt }, 200);
}
