// Email Intake Step 5: decide what the user should look at first, and be able
// to say why. Every signal here is deterministic and carries a fixed weight, so
// the order of the queue is reproducible and each row can show the reasons that
// produced it. No AI call, no model drift, no hidden ranking.
import { extractEmailDomain } from "./company-match";
import type { EmailIntakeListItem } from "./types";

export type TriageReasonCode =
  | "confirmed_company"
  | "suggested_company"
  | "resembles_tracked_company"
  | "commercial_signal"
  | "captured_content"
  | "recent"
  | "unidentified_sender"
  | "low_confidence"
  | "routine_newsletter"
  | "duplicate_copy";

export type TriageReason = {
  code: TriageReasonCode;
  label: string;
  weight: number;
};

export type TriagePriority = {
  score: number;
  reasons: TriageReason[];
};

export type TrackedCompany = { id: string; name: string; websiteUrl: string | null };

export type TriageLinkSummary = {
  content: number;
  social: number;
  tracking: number;
  unsubscribe: number;
  total: number;
};

export const EMPTY_LINK_SUMMARY: TriageLinkSummary = {
  content: 0, social: 0, tracking: 0, unsubscribe: 0, total: 0,
};

export type TriageDuplicateLink = {
  canonicalEmailId: string;
  similarity: number;
  kind: "exact" | "near";
};

const WEIGHTS = {
  confirmedCompany: 40,
  suggestedCompany: 24,
  resemblesTrackedCompany: 30,
  commercialSignal: 18,
  commercialSignalExtraTheme: 6,
  capturedContent: 14,
  unidentifiedSender: 10,
  lowConfidence: 8,
  routineNewsletter: -20,
  duplicateCopy: -35,
} as const;

const RECENCY_STEPS: Array<{ maxDays: number; weight: number; label: string }> = [
  { maxDays: 1, weight: 20, label: "Arrived today" },
  { maxDays: 3, weight: 14, label: "Arrived this week" },
  { maxDays: 7, weight: 8, label: "Arrived this week" },
  { maxDays: 30, weight: 3, label: "Arrived this month" },
];

export const LOW_CONFIDENCE_THRESHOLD = 0.7;

// Themes a product marketing manager acts on. Matched against subject, note and
// body snippet as whole words so "planning" does not count as a pricing signal.
const COMMERCIAL_THEMES: Array<{ theme: string; terms: string[] }> = [
  {
    theme: "pricing",
    terms: [
      "pricing", "price", "prices", "price increase", "cost", "discount", "% off", "percent off",
      "save", "deal", "lifetime", "free trial", "per seat", "per user", "plan", "plans", "tier",
      "tiers", "packaging", "quote", "renewal",
    ],
  },
  {
    theme: "offer",
    terms: [
      "offer", "promo", "promotion", "coupon", "limited time", "last chance", "sale", "bundle",
      "upgrade", "black friday", "expires", "ends today",
    ],
  },
  {
    theme: "launch",
    terms: [
      "launch", "launching", "launched", "introducing", "now available", "new release",
      "announcing", "announcement", "general availability", "beta", "early access", "changelog",
      "what's new", "whats new", "new feature", "roadmap",
    ],
  },
];

// Signs a message is a routine send with nothing new in it. Only demotes when
// no commercial theme and no captured content were found, so a newsletter that
// announces a price change still ranks.
const ROUTINE_NEWSLETTER_TERMS = [
  "newsletter", "weekly digest", "daily digest", "this week in", "roundup", "round-up",
  "view in browser", "unsubscribe",
];

function haystack(email: EmailIntakeListItem): string {
  return [email.subject, email.noteText, email.bodySnippet]
    .filter(Boolean)
    .join(" \n ")
    .toLowerCase();
}

function containsTerm(text: string, term: string): boolean {
  const index = text.indexOf(term);
  if (index === -1) return false;
  const before = text[index - 1];
  const after = text[index + term.length];
  const isBoundary = (character: string | undefined) => character === undefined || !/[a-z0-9]/.test(character);
  return isBoundary(before) && isBoundary(after);
}

export function detectCommercialThemes(email: EmailIntakeListItem): string[] {
  const text = haystack(email);
  if (!text) return [];
  return COMMERCIAL_THEMES
    .filter((entry) => entry.terms.some((term) => containsTerm(text, term)))
    .map((entry) => entry.theme);
}

function looksRoutine(email: EmailIntakeListItem): boolean {
  const text = haystack(email);
  return ROUTINE_NEWSLETTER_TERMS.some((term) => containsTerm(text, term));
}

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((token) => token.length > 2);
}

function bigrams(value: string): Set<string> {
  const normalized = value.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const result = new Set<string>();
  for (let index = 0; index + 1 < normalized.length; index += 1) {
    result.add(normalized.slice(index, index + 2));
  }
  return result;
}

// Dice coefficient over character bigrams: close enough to catch
// "tangelo-pulse.com" against "Tangelo", strict enough to leave unrelated
// vendors alone. Used only to *suggest* a company, never to assign one.
export function nameSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const left = bigrams(a);
  const right = bigrams(b);
  if (!left.size || !right.size) return a.toLowerCase() === b.toLowerCase() ? 1 : 0;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

export const COMPANY_RESEMBLANCE_THRESHOLD = 0.7;

function companyDomainRoot(websiteUrl: string | null): string | null {
  if (!websiteUrl) return null;
  try {
    const host = new URL(websiteUrl).hostname.toLowerCase().replace(/^www\./, "");
    return host.split(".")[0] || null;
  } catch {
    return null;
  }
}

export type CompanyResemblance = {
  companyId: string;
  companyName: string;
  similarity: number;
  matchedOn: "sender domain" | "sender name";
};

// A sender we have never confirmed, whose domain or display name reads like a
// company the user already tracks. This is the "new competitor just emailed
// you" case that would otherwise sit at the bottom of a date-sorted list.
export function findCompanyResemblance(
  email: Pick<EmailIntakeListItem, "originalSenderEmail" | "originalSenderName">,
  companies: TrackedCompany[],
): CompanyResemblance | null {
  const domainRoot = email.originalSenderEmail
    ? (extractEmailDomain(email.originalSenderEmail)?.split(".")[0] ?? null)
    : null;
  const senderNameTokens = tokens(email.originalSenderName ?? "");
  let best: CompanyResemblance | null = null;
  for (const company of companies) {
    const targets = [company.name, companyDomainRoot(company.websiteUrl)].filter(Boolean) as string[];
    for (const target of targets) {
      if (domainRoot) {
        const similarity = nameSimilarity(domainRoot, target);
        if (similarity >= COMPANY_RESEMBLANCE_THRESHOLD && (!best || similarity > best.similarity)) {
          best = { companyId: company.id, companyName: company.name, similarity, matchedOn: "sender domain" };
        }
      }
      for (const token of senderNameTokens) {
        const similarity = nameSimilarity(token, target);
        if (similarity >= COMPANY_RESEMBLANCE_THRESHOLD && (!best || similarity > best.similarity)) {
          best = { companyId: company.id, companyName: company.name, similarity, matchedOn: "sender name" };
        }
      }
    }
  }
  return best;
}

export type TriageContext = {
  links: TriageLinkSummary;
  duplicate: TriageDuplicateLink | null;
  resemblance: CompanyResemblance | null;
  now: Date;
};

function ageInDays(email: EmailIntakeListItem, now: Date): number {
  const timestamp = Date.parse(email.sentAt ?? email.receivedAt);
  if (Number.isNaN(timestamp)) return Number.POSITIVE_INFINITY;
  return (now.getTime() - timestamp) / (24 * 60 * 60 * 1000);
}

export function scoreEmailPriority(
  email: EmailIntakeListItem,
  context: TriageContext,
): TriagePriority {
  const reasons: TriageReason[] = [];
  const add = (code: TriageReasonCode, label: string, weight: number) => {
    reasons.push({ code, label, weight });
  };

  if (email.matchedCompany?.status === "confirmed") {
    add("confirmed_company", `Confirmed · ${email.matchedCompany.companyName}`, WEIGHTS.confirmedCompany);
  } else if (email.matchedCompany?.status === "suggested") {
    add("suggested_company", `Suggested · ${email.matchedCompany.companyName}`, WEIGHTS.suggestedCompany);
  } else if (context.resemblance) {
    add(
      "resembles_tracked_company",
      `Looks like ${context.resemblance.companyName}`,
      WEIGHTS.resemblesTrackedCompany,
    );
  }

  const themes = detectCommercialThemes(email);
  if (themes.length) {
    const weight = WEIGHTS.commercialSignal + (themes.length - 1) * WEIGHTS.commercialSignalExtraTheme;
    add("commercial_signal", `Mentions ${themes.join(", ")}`, weight);
  }

  const capturedLinks = context.links.content + context.links.social;
  if (capturedLinks > 0) {
    add(
      "captured_content",
      capturedLinks === 1 ? "1 content link" : `${capturedLinks} content links`,
      WEIGHTS.capturedContent,
    );
  }

  const age = ageInDays(email, context.now);
  const recency = RECENCY_STEPS.find((step) => age <= step.maxDays);
  if (recency) add("recent", recency.label, recency.weight);

  if (!email.originalSenderEmail) {
    add("unidentified_sender", "Sender not identified", WEIGHTS.unidentifiedSender);
  }
  if (email.overallConfidence < LOW_CONFIDENCE_THRESHOLD) {
    add("low_confidence", `Parsed at ${Math.round(email.overallConfidence * 100)}%`, WEIGHTS.lowConfidence);
  }

  if (!themes.length && capturedLinks === 0 && looksRoutine(email)) {
    add("routine_newsletter", "Routine send, no new signal", WEIGHTS.routineNewsletter);
  }

  if (context.duplicate) {
    add(
      "duplicate_copy",
      context.duplicate.kind === "exact" ? "Exact copy of an earlier email" : "Near-copy of an earlier email",
      WEIGHTS.duplicateCopy,
    );
  }

  // Not clamped at zero: a demoted row has to be able to sort below a row with
  // no signals at all, otherwise every quiet email ties with every duplicate.
  const score = reasons.reduce((total, reason) => total + reason.weight, 0);
  reasons.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight) || a.code.localeCompare(b.code));
  return { score, reasons };
}

export type TriageSuggestionAction =
  | "archive_duplicate"
  | "confirm_match"
  | "match_company"
  | "mark_not_company"
  | "needs_manual_parse";

export type TriageSuggestion = {
  action: TriageSuggestionAction;
  label: string;
  reason: string;
  companyId: string | null;
  companyName: string | null;
};

export function suggestTriageAction(
  email: EmailIntakeListItem,
  context: Pick<TriageContext, "duplicate" | "resemblance">,
): TriageSuggestion | null {
  if (context.duplicate) {
    return {
      action: "archive_duplicate",
      label: "Archive this copy",
      reason: context.duplicate.kind === "exact"
        ? "An identical email is already preserved; the copy stays linked, never deleted."
        : `${Math.round(context.duplicate.similarity * 100)}% of the body matches an earlier email.`,
      companyId: null,
      companyName: null,
    };
  }
  if (email.matchedCompany?.status === "suggested") {
    return {
      action: "confirm_match",
      label: `Confirm ${email.matchedCompany.companyName}`,
      reason: `The sender domain matches ${email.matchedCompany.companyName} at ${Math.round(email.matchedCompany.confidence * 100)}% confidence.`,
      companyId: email.matchedCompany.companyId,
      companyName: email.matchedCompany.companyName,
    };
  }
  if (!email.originalSenderEmail || email.overallConfidence < LOW_CONFIDENCE_THRESHOLD) {
    return {
      action: "needs_manual_parse",
      label: "Open to correct parsing",
      reason: email.originalSenderEmail
        ? `Parsing finished at ${Math.round(email.overallConfidence * 100)}% confidence, below the automatic threshold.`
        : "No sender could be identified from the forwarded source.",
      companyId: null,
      companyName: null,
    };
  }
  if (!email.matchedCompany && context.resemblance) {
    return {
      action: "match_company",
      label: `Match to ${context.resemblance.companyName}`,
      reason: `The ${context.resemblance.matchedOn} resembles ${context.resemblance.companyName} (${Math.round(context.resemblance.similarity * 100)}% similar).`,
      companyId: context.resemblance.companyId,
      companyName: context.resemblance.companyName,
    };
  }
  if (!email.matchedCompany) {
    return {
      action: "mark_not_company",
      label: "Mark sender as not a company",
      reason: "No tracked company resembles this sender, so future emails can skip recognition.",
      companyId: null,
      companyName: null,
    };
  }
  return null;
}

export type TriageRow = {
  email: EmailIntakeListItem;
  priority: TriagePriority;
  suggestion: TriageSuggestion | null;
  duplicate: TriageDuplicateLink | null;
  duplicateCount: number;
  links: TriageLinkSummary;
};

export function rankTriageQueue(input: {
  emails: EmailIntakeListItem[];
  linksByEmailId: Map<string, TriageLinkSummary>;
  duplicatesByEmailId: Map<string, TriageDuplicateLink>;
  companies: TrackedCompany[];
  now?: Date;
}): TriageRow[] {
  const now = input.now ?? new Date();
  const copiesByCanonical = new Map<string, number>();
  for (const link of input.duplicatesByEmailId.values()) {
    copiesByCanonical.set(link.canonicalEmailId, (copiesByCanonical.get(link.canonicalEmailId) ?? 0) + 1);
  }
  return input.emails
    .map((email): TriageRow => {
      const links = input.linksByEmailId.get(email.id) ?? EMPTY_LINK_SUMMARY;
      const duplicate = input.duplicatesByEmailId.get(email.id) ?? null;
      const resemblance = email.matchedCompany
        ? null
        : findCompanyResemblance(email, input.companies);
      const context: TriageContext = { links, duplicate, resemblance, now };
      return {
        email,
        priority: scoreEmailPriority(email, context),
        suggestion: suggestTriageAction(email, context),
        duplicate,
        duplicateCount: copiesByCanonical.get(email.id) ?? 0,
        links,
      };
    })
    .sort((a, b) => {
      if (b.priority.score !== a.priority.score) return b.priority.score - a.priority.score;
      const aTime = Date.parse(a.email.receivedAt);
      const bTime = Date.parse(b.email.receivedAt);
      if (aTime !== bTime) return bTime - aTime;
      return a.email.id.localeCompare(b.email.id);
    });
}
