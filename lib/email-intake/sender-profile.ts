// Email Intake Step 4: turn the user-correction ledger (ei_user_feedback_events)
// into something reusable -- a per-sender profile, rule suggestions the user
// must confirm, and a resolution plan that skips fetches a confirmed rule has
// already answered. Everything here is deterministic and side-effect free so
// the learned behaviour can be explained back to the user and tested directly.
import { isBrowserPreviewLabel, isUnsubscribeLabel } from "@/supabase/functions/_shared/link-evidence";
import { extractEmailDomain } from "./company-match";
import type {
  EmailIntakeFeedbackEvent,
  EmailIntakeLinkEvidence,
  EmailIntakeSenderLinkRule,
} from "./types";

export const DEFAULT_RULE_SUGGESTION_THRESHOLD = 3;

type LinkCategory = EmailIntakeLinkEvidence["category"];
type SignatureInput = { rawUrl: string; label: string | null };

// Path segments that are per-recipient/per-send tokens rather than a stable
// route (`/e3t/Ctc/<40-char token>`, `/click/12345`). Collapsing them is what
// makes "the same link" recognizable across two different emails; an actual
// route segment like `nrd.php` keeps its dot and is never collapsed.
const OPAQUE_PATH_SEGMENT = /^(?:\d+|[A-Za-z0-9_-]{12,})$/;

function normalizedPath(pathname: string) {
  const segments = pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => (OPAQUE_PATH_SEGMENT.test(segment) ? "*" : segment.toLowerCase()));
  return segments.length ? `/${segments.join("/")}` : "/";
}

// The same ESP host+path serves both the "View in browser" link and the
// "Unsubscribe" link (see the harvested fixture), so the label class is part
// of the identity -- otherwise a rule taught on one would silently swallow
// the other.
function labelClass(label: string | null) {
  if (isBrowserPreviewLabel(label)) return "browser-preview";
  if (isUnsubscribeLabel(label)) return "unsubscribe";
  return "link";
}

export function linkSignature(link: SignatureInput): string {
  const suffix = labelClass(link.label);
  try {
    const parsed = new URL(link.rawUrl);
    return `${parsed.hostname.toLowerCase()}${normalizedPath(parsed.pathname)}#${suffix}`;
  } catch {
    return `invalid-url#${suffix}`;
  }
}

export function describeLinkSignature(link: SignatureInput): string {
  const trimmedLabel = link.label?.replace(/\s+/g, " ").trim();
  const host = (() => {
    try {
      return new URL(link.rawUrl).hostname.toLowerCase();
    } catch {
      return link.rawUrl.slice(0, 80);
    }
  })();
  return trimmedLabel ? `“${trimmedLabel.slice(0, 80)}” links on ${host}` : `Links on ${host}`;
}

export type SenderProfile = {
  senderEmailNormalized: string | null;
  senderDomain: string | null;
  redirectHosts: string[];
  categoryMix: Record<LinkCategory, number>;
  linkCount: number;
  dismissedLinkCount: number;
  dismissedLinkRate: number;
  confirmedCompanyName: string | null;
  recentCorrections: Array<{
    eventType: EmailIntakeFeedbackEvent["eventType"];
    target: string | null;
    before: unknown;
    after: unknown;
    at: string;
  }>;
};

const EMPTY_CATEGORY_MIX: Record<LinkCategory, number> = {
  tracking: 0, unsubscribe: 0, unclassified: 0, content: 0, social: 0, utility: 0,
};

const CORRECTION_EVENT_TYPES = new Set<EmailIntakeFeedbackEvent["eventType"]>([
  "field_corrected", "not_company", "match_rejected", "match_confirmed", "analysis_comment",
]);

export function buildSenderProfile(input: {
  senderEmailNormalized: string | null;
  events: EmailIntakeFeedbackEvent[];
  links: Array<Pick<EmailIntakeLinkEvidence, "rawUrl" | "resolvedUrl" | "category" | "dismissedAt">>;
  confirmedCompanyName?: string | null;
  correctionLimit?: number;
}): SenderProfile {
  const categoryMix = { ...EMPTY_CATEGORY_MIX };
  const redirectHosts = new Set<string>();
  let dismissedLinkCount = 0;
  for (const link of input.links) {
    categoryMix[link.category] += 1;
    if (link.dismissedAt) dismissedLinkCount += 1;
    try {
      redirectHosts.add(new URL(link.rawUrl).hostname.toLowerCase());
    } catch {
      // A malformed stored URL contributes no host signal.
    }
  }
  const corrections = input.events
    .filter((event) => CORRECTION_EVENT_TYPES.has(event.eventType))
    .slice(0, input.correctionLimit ?? 8)
    .map((event) => ({
      eventType: event.eventType,
      target: event.targetRef,
      before: event.beforeValue,
      after: event.afterValue,
      at: event.createdAt,
    }));
  return {
    senderEmailNormalized: input.senderEmailNormalized,
    senderDomain: input.senderEmailNormalized ? extractEmailDomain(input.senderEmailNormalized) : null,
    redirectHosts: [...redirectHosts].sort(),
    categoryMix,
    linkCount: input.links.length,
    dismissedLinkCount,
    dismissedLinkRate: input.links.length ? dismissedLinkCount / input.links.length : 0,
    confirmedCompanyName: input.confirmedCompanyName ?? null,
    recentCorrections: corrections,
  };
}

export type LinkRuleSuggestion = {
  senderEmailNormalized: string;
  linkSignature: string;
  action: "dismiss";
  description: string;
  observationCount: number;
  sampleEmailId: string | null;
};

type LinkEventPayload = { rawUrl?: unknown; label?: unknown };

function payloadSignatureInput(event: EmailIntakeFeedbackEvent): SignatureInput | null {
  const payload = (event.afterValue ?? event.beforeValue) as LinkEventPayload | null;
  if (!payload || typeof payload.rawUrl !== "string") return null;
  return { rawUrl: payload.rawUrl, label: typeof payload.label === "string" ? payload.label : null };
}

// One dismissal per email counts once, and a later restore in the same email
// cancels it -- a rule should follow a repeated deliberate judgement, not a
// single email that happened to contain the same tracker five times.
export function suggestLinkRules(input: {
  senderEmailNormalized: string | null;
  events: EmailIntakeFeedbackEvent[];
  existingRules: EmailIntakeSenderLinkRule[];
  threshold?: number;
}): LinkRuleSuggestion[] {
  const sender = input.senderEmailNormalized;
  if (!sender) return [];
  const threshold = input.threshold ?? DEFAULT_RULE_SUGGESTION_THRESHOLD;
  const ruled = new Set(
    input.existingRules
      .filter((rule) => rule.senderEmailNormalized === sender)
      .map((rule) => rule.linkSignature),
  );

  const latestPerEmailSignature = new Map<string, EmailIntakeFeedbackEvent>();
  const descriptions = new Map<string, string>();
  for (const event of input.events) {
    if (event.eventType !== "link_dismissed" && event.eventType !== "link_restored") continue;
    if (event.senderEmailNormalized !== sender) continue;
    const signature = event.targetRef;
    if (!signature || ruled.has(signature)) continue;
    const key = `${event.emailId ?? "unknown"}::${signature}`;
    const seen = latestPerEmailSignature.get(key);
    if (!seen || seen.createdAt < event.createdAt) latestPerEmailSignature.set(key, event);
    if (!descriptions.has(signature)) {
      const signatureInput = payloadSignatureInput(event);
      if (signatureInput) descriptions.set(signature, describeLinkSignature(signatureInput));
    }
  }

  const perSignature = new Map<string, { count: number; sampleEmailId: string | null }>();
  for (const event of latestPerEmailSignature.values()) {
    if (event.eventType !== "link_dismissed") continue;
    const signature = event.targetRef!;
    const current = perSignature.get(signature) ?? { count: 0, sampleEmailId: event.emailId };
    perSignature.set(signature, { count: current.count + 1, sampleEmailId: current.sampleEmailId });
  }

  return [...perSignature.entries()]
    .filter(([, stats]) => stats.count >= threshold)
    .map(([signature, stats]) => ({
      senderEmailNormalized: sender,
      linkSignature: signature,
      action: "dismiss" as const,
      description: descriptions.get(signature) ?? signature,
      observationCount: stats.count,
      sampleEmailId: stats.sampleEmailId,
    }))
    .sort((left, right) => right.observationCount - left.observationCount);
}

export function findMatchingRule(
  link: SignatureInput,
  rules: EmailIntakeSenderLinkRule[],
): EmailIntakeSenderLinkRule | null {
  const signature = linkSignature(link);
  return rules.find((rule) => rule.linkSignature === signature) ?? null;
}

export type LinkResolutionDecision =
  | { linkId: string; action: "fetch" }
  | { linkId: string; action: "skip"; ruleId: string; reason: string; category: LinkCategory | null };

// A confirmed rule is the whole point of Step 4: the fetch it replaces is the
// cost the user stops paying. Observation alone never skips -- it only feeds
// suggestLinkRules, so nothing is ever applied that the user did not confirm.
export function planLinkResolution(input: {
  links: Array<Pick<EmailIntakeLinkEvidence, "id" | "rawUrl" | "label">>;
  rules: EmailIntakeSenderLinkRule[];
}): LinkResolutionDecision[] {
  return input.links.map((link) => {
    const rule = findMatchingRule(link, input.rules);
    if (!rule) return { linkId: link.id, action: "fetch" as const };
    return {
      linkId: link.id,
      action: "skip" as const,
      ruleId: rule.id,
      reason: rule.description,
      category: rule.category,
    };
  });
}

export type LinkEvidenceWithRule = EmailIntakeLinkEvidence & {
  learnedRule: { ruleId: string; description: string } | null;
};

// Presentation overlay, not a write: a confirmed dismiss rule hides matching
// links immediately without mutating stored evidence, and an explicit restore
// of that individual link always wins over the rule.
export function applyLinkRulesToEvidence(input: {
  links: EmailIntakeLinkEvidence[];
  rules: EmailIntakeSenderLinkRule[];
  restoredLinkIds?: string[];
}): LinkEvidenceWithRule[] {
  const restored = new Set(input.restoredLinkIds ?? []);
  return input.links.map((link) => {
    if (link.dismissedAt || restored.has(link.id)) return { ...link, learnedRule: null };
    const rule = findMatchingRule(link, input.rules);
    if (!rule || rule.action !== "dismiss") return { ...link, learnedRule: null };
    return {
      ...link,
      dismissedAt: rule.createdAt,
      learnedRule: { ruleId: rule.id, description: rule.description },
    };
  });
}
