const PUBLIC_EMAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com",
  "yahoo.com", "icloud.com", "aol.com", "protonmail.com", "proton.me", "gmx.com",
  "msn.com", "mail.com",
]);

export function extractEmailDomain(emailAddress: string): string | null {
  const at = emailAddress.lastIndexOf("@");
  if (at === -1) return null;
  const domain = emailAddress.slice(at + 1).trim().toLowerCase();
  return domain || null;
}

function domainFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export type CompanyMatchCandidate = { id: string; name: string; websiteUrl: string | null };
export type SenderPatternSummary = { patternType: "not_company" | "company_override" | "instruction" };

export type CompanyMatchResult = { companyId: string; companyName: string; confidence: number };

// Domain-based recognition only: a sender's email domain is compared against each
// ComPete company's website domain. A "not_company" remembered pattern (see
// ei_sender_patterns) always overrides this - it exists precisely so a
// spoofed/lookalike sender is never re-tagged automatically after a user corrects it.
export function matchSenderToCompany(
  senderEmailNormalized: string | null,
  companies: CompanyMatchCandidate[],
  patterns: SenderPatternSummary[],
): CompanyMatchResult | null {
  if (!senderEmailNormalized) return null;
  if (patterns.some((pattern) => pattern.patternType === "not_company")) return null;
  const senderDomain = extractEmailDomain(senderEmailNormalized);
  if (!senderDomain || PUBLIC_EMAIL_DOMAINS.has(senderDomain)) return null;
  for (const company of companies) {
    if (!company.websiteUrl) continue;
    const companyDomain = domainFromUrl(company.websiteUrl);
    if (!companyDomain) continue;
    if (senderDomain === companyDomain || senderDomain.endsWith(`.${companyDomain}`)) {
      return { companyId: company.id, companyName: company.name, confidence: 0.9 };
    }
  }
  return null;
}
