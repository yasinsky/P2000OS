export const CAPTURE_HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$/;

export function captureHandleFormatError(handle: string): string | null {
  if (handle.length < 3 || handle.length > 32 || !CAPTURE_HANDLE_PATTERN.test(handle)) {
    return "Use 3–32 lowercase letters, numbers, and dashes only, with a letter or number at each end.";
  }
  return null;
}

export function formatCaptureAddress(handle: string, suffix: string, domain: string) {
  return `${handle}.${suffix}@${domain}`;
}

export function extractCaptureHandle(
  recipient: string | null | undefined,
  suffix = "hi",
): string | null {
  const localPart = recipient?.trim().split("@", 1)[0]?.toLowerCase();
  if (!localPart) return null;

  const normalizedSuffix = suffix.trim().toLowerCase() || "hi";
  const suffixMarker = `.${normalizedSuffix}`;
  return localPart.endsWith(suffixMarker)
    ? localPart.slice(0, -suffixMarker.length) || null
    : localPart;
}
