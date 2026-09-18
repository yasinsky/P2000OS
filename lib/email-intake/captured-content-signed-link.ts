import { SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS } from "../../supabase/functions/_shared/email-preview";

export type CapturedContentCandidate = {
  userId: string;
  category: string;
  storedContentPath: string | null;
};

export type CapturedContentSignedLinkDependencies = {
  getAuthenticatedUserId(): Promise<string | null>;
  loadCandidate(emailId: string, linkId: string): Promise<CapturedContentCandidate | null>;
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

// A content link's captured document is 1:1, unversioned Storage content
// (unlike the checksum-matched preview artifacts mintPreviewSignedLink
// validates) -- ownership via the row's user_id plus the select-own RLS
// policy on the email-link-content bucket is the security boundary here.
export async function mintCapturedContentSignedLink(
  dependencies: CapturedContentSignedLinkDependencies,
  emailId: string,
  linkId: string,
) {
  const userId = await dependencies.getAuthenticatedUserId();
  if (!userId) return json({ error: "Unauthorized" }, 401);

  const candidate = await dependencies.loadCandidate(emailId, linkId);
  if (!candidate || candidate.userId !== userId) return json({ error: "Not found" }, 404);
  if (candidate.category !== "content" || !candidate.storedContentPath) {
    return json({ error: "No captured content is available for this link." }, 404);
  }

  const signedUrl = await dependencies.createSignedUrl(
    candidate.storedContentPath,
    SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS,
  );
  if (!signedUrl) return json({ error: "Not found" }, 404);
  const expiresAt = new Date(
    dependencies.now().getTime() + SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS * 1000,
  ).toISOString();
  return json({ url: signedUrl, expiresAt }, 200);
}
