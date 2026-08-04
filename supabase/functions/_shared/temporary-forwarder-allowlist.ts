/**
 * Temporary branch-only bypass while these forwarding addresses are pending
 * verification. Remove this module and restore database-only verification
 * before merging the branch into the canonical product.
 */
export const TEMPORARY_ALLOWED_FORWARDERS = [
  "yasinsky.dv@gmail.com",
  "dmitriy@ctrlprint.se",
] as const;

const temporaryAllowedForwarders = new Set<string>(TEMPORARY_ALLOWED_FORWARDERS);

export function isTemporarilyAllowedForwarder(email: string): boolean {
  return temporaryAllowedForwarders.has(email.toLowerCase());
}

export function canProcessForwardingSender({
  normalizedEmail,
  hasEnabledAddress,
  isVerified,
}: {
  normalizedEmail: string;
  hasEnabledAddress: boolean;
  isVerified: boolean;
}): boolean {
  if (!hasEnabledAddress) return false;
  return isVerified || isTemporarilyAllowedForwarder(normalizedEmail);
}
