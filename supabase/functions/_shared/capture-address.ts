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

/** The address with a per-workstream tag: {handle}.{suffix}+{token}@{domain}. */
export function formatTaggedCaptureAddress(handle: string, suffix: string, domain: string, token: string) {
  return `${handle}.${suffix}+${token}@${domain}`;
}

/** The tag after the `+`, lowercased, or null. Only letters and digits are accepted. */
export function extractCaptureTag(recipient: string | null | undefined): string | null {
  const localPart = recipient?.trim().split("@", 1)[0]?.toLowerCase();
  const plus = localPart?.indexOf("+") ?? -1;
  if (!localPart || plus < 0) return null;
  const tag = localPart.slice(plus + 1);
  return /^[a-z0-9]{16,32}$/.test(tag) ? tag : null;
}

export function extractCaptureHandle(
  recipient: string | null | undefined,
  suffix = "hi",
): string | null {
  // A tag never changes which handle the mail is for.
  const localPart = recipient?.trim().split("@", 1)[0]?.toLowerCase().split("+", 1)[0];
  if (!localPart) return null;

  const normalizedSuffix = suffix.trim().toLowerCase() || "hi";
  const suffixMarker = `.${normalizedSuffix}`;
  return localPart.endsWith(suffixMarker)
    ? localPart.slice(0, -suffixMarker.length) || null
    : localPart;
}
