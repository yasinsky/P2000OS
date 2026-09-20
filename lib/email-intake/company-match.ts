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

export type StoredCompanyMatch = CompanyMatchResult;

function normalizedCompanyName(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}

// Email Intake matches live in Supabase while the Market Signals company
// catalogue lives in D1. A saved suggestion can therefore carry an ID from a
// different runtime even though the same company exists in the current D1.
// Prefer the saved ID, then safely rebind only when its saved display name has
// one unambiguous active-company match.
export function resolveStoredCompanyMatch(
  storedMatch: StoredCompanyMatch,
  companies: CompanyMatchCandidate[],
  senderEmailNormalized?: string | null,
): CompanyMatchResult | null {
  const byId = companies.find((company) => company.id === storedMatch.companyId);
  if (byId) {
    return {
      companyId: byId.id,
      companyName: byId.name,
      confidence: storedMatch.confidence,
    };
  }

  const storedName = normalizedCompanyName(storedMatch.companyName);
  const byName = companies.filter((company) => normalizedCompanyName(company.name) === storedName);
  if (byName.length === 1) {
    return {
      companyId: byName[0].id,
      companyName: byName[0].name,
      confidence: storedMatch.confidence,
    };
  }

  const byDomain = matchSenderToCompany(senderEmailNormalized ?? null, companies, []);
  return byDomain ? { ...byDomain, confidence: storedMatch.confidence } : null;
}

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
