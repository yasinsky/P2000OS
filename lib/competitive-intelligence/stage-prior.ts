/**
 * Buying-stage vocabulary and the deterministic stage prior (signals PRD, plan 5.D).
 * Pure and dependency-free so client components can import the vocabulary.
 *
 * The prior is a path/title/host rule per stage. It is stored next to the AI result
 * (ci_evidence_stage), never instead of it. When no rule matches there is no prior:
 * an honest "unknown" beats a guessed stage.
 */

export const CI_STAGE_POLICY_VERSION = "1.0.0";

/** Mirrors the buying_stage rows seeded by migration 0029 (a test enforces it). */
export const CI_BUYING_STAGES = [
  ["problem_identification", "Problem identification"],
  ["solution_exploration", "Solution exploration"],
  ["requirements_building", "Requirements building"],
  ["supplier_selection", "Supplier selection"],
  ["validation_consensus", "Validation & consensus"],
  ["purchase_onboarding", "Purchase & onboarding"],
  ["adoption_use", "Adoption & use"],
  ["renewal_expansion", "Renewal & expansion"],
] as const;

export type CiBuyingStageSlug = (typeof CI_BUYING_STAGES)[number][0];

export const CI_BUYING_STAGE_SLUGS: readonly string[] = CI_BUYING_STAGES.map(([slug]) => slug);

export function isBuyingStageSlug(value: unknown): value is CiBuyingStageSlug {
  return typeof value === "string" && CI_BUYING_STAGE_SLUGS.includes(value);
}

export function buyingStageLabel(slug: string | null | undefined) {
  return CI_BUYING_STAGES.find(([candidate]) => candidate === slug)?.[1] ?? null;
}

/** Disagreement between the prior and the AI result lowers confidence by this fixed amount (0 to 1 scale). */
export const CI_STAGE_DISAGREEMENT_PENALTY = 0.25;

export interface StagePriorRule {
  /** Stable id stored in ci_evidence_stage.prior_rule and cited by policy-change proposals. */
  id: string;
  stage: CiBuyingStageSlug;
  /** Which part of the page the rule reads. */
  on: "path" | "host" | "title";
  pattern: RegExp;
  /** Human description of the rule for the evidence page and the policy report. */
  description: string;
  /** Prior confidence on the 0 to 1 scale. Path rules are stronger than title-only rules. */
  confidence: number;
}

/**
 * Ordered within the host/path rules and within the title rules: the first match wins, so
 * the more specific stages come before the broad ones. Editing this list is a policy change and bumps CI_STAGE_POLICY_VERSION.
 */
export const CI_STAGE_PRIOR_RULES: readonly StagePriorRule[] = [
  { id: "SP-01", stage: "supplier_selection", on: "path", pattern: /(^|\/)(vs|versus|alternatives?|alternative-to|compare|comparison|competitors?)(\/|-|$)|-vs-/i, description: "Path names a comparison or alternatives page", confidence: 0.85 },
  { id: "SP-02", stage: "supplier_selection", on: "title", pattern: /\b(vs\.?|versus|alternatives? to|compared to|comparison)\b/i, description: "Title frames a comparison", confidence: 0.6 },
  { id: "SP-03", stage: "purchase_onboarding", on: "path", pattern: /(^|\/)(pricing|prices?|plans?|packages?|buy|checkout|quote|signup|sign-up|free-trial|trial|demo|get-started|onboarding|implementation|migrat(e|ion)|switch(ing)?)(\/|-|$)/i, description: "Path is pricing, signup, onboarding or migration", confidence: 0.85 },
  { id: "SP-04", stage: "purchase_onboarding", on: "title", pattern: /\b(pricing|plans? (and|&) pricing|free trial|implementation guide|migration guide|getting started)\b/i, description: "Title is about pricing, trials or implementation", confidence: 0.6 },
  { id: "SP-05", stage: "renewal_expansion", on: "path", pattern: /(^|\/)(customer-success|success-stor(y|ies)|upgrade|renewals?|expansion|add-ons?|loyalty)(\/|-|$)/i, description: "Path is an upgrade, renewal or customer-success page", confidence: 0.8 },
  { id: "SP-06", stage: "renewal_expansion", on: "title", pattern: /\b(upgrade (to|your)|renewal|add-on|expands? (to|into)|new tier)\b/i, description: "Title announces an upgrade or expansion", confidence: 0.55 },
  { id: "SP-07", stage: "requirements_building", on: "path", pattern: /(^|\/)(rfp|rfi|checklist|buyers?-guide|requirements?|evaluation|evaluate|templates?|selection-guide)(\/|-|$)/i, description: "Path is a checklist, RFP or buyer's guide", confidence: 0.8 },
  { id: "SP-08", stage: "requirements_building", on: "title", pattern: /\b(rfp|checklist|buyer'?s guide|requirements? (for|template)|how to (choose|evaluate|select))\b/i, description: "Title is a checklist or selection guide", confidence: 0.6 },
  { id: "SP-09", stage: "validation_consensus", on: "path", pattern: /(^|\/)(security|trust|compliance|certifications?|privacy|customers?|case-stud(y|ies)|references?|analyst|awards?|reviews?|testimonials?)(\/|-|$)/i, description: "Path is security, compliance, customers or references", confidence: 0.85 },
  { id: "SP-10", stage: "validation_consensus", on: "title", pattern: /\b(soc 2|iso 27001|gdpr|security (overview|whitepaper)|case study|customer stor(y|ies)|named a leader|analyst)\b/i, description: "Title cites assurance, analysts or customer proof", confidence: 0.6 },
  { id: "SP-11", stage: "adoption_use", on: "host", pattern: /^(docs|help|support|developer|developers|learn|academy|kb)\./i, description: "Host is a docs, help or support site", confidence: 0.85 },
  { id: "SP-12", stage: "adoption_use", on: "path", pattern: /(^|\/)(docs?|documentation|help|support|kb|knowledge-base|guides?|tutorials?|how-to|release-notes|changelog|whats-new|what-s-new|releases|api|reference|faq)(\/|-|$)/i, description: "Path is documentation, help, tutorials or release notes", confidence: 0.85 },
  { id: "SP-13", stage: "adoption_use", on: "title", pattern: /\b(release notes|changelog|what'?s new|tutorial|how to use|user guide)\b/i, description: "Title is release notes or a tutorial", confidence: 0.6 },
  { id: "SP-14", stage: "solution_exploration", on: "path", pattern: /(^|\/)(solutions?|use-cases?|platform|products?|features?|capabilities|industries|resources\/(guides?|ebooks?|whitepapers?)|what-is)(\/|-|$)/i, description: "Path frames a solution, product area or approach", confidence: 0.6 },
  { id: "SP-15", stage: "problem_identification", on: "path", pattern: /(^|\/)(problems?|challenges?|state-of|trends?|research|reports?|insights|why-)(\/|-|$)/i, description: "Path names a problem, trend or research report", confidence: 0.55 },
  { id: "SP-16", stage: "problem_identification", on: "title", pattern: /\b(the (cost|risk|problem) of|why .* (fail|break|struggle)|challenges? (of|in|facing)|state of)\b/i, description: "Title names a pain without a solution", confidence: 0.5 },
];

export interface StagePrior {
  slug: CiBuyingStageSlug;
  ruleId: string;
  rule: string;
  /** 0 to 1 */
  confidence: number;
  policyVersion: string;
}

function pathOf(url: string | null | undefined) {
  if (!url) return { host: "", path: "" };
  try {
    const parsed = new URL(url);
    return { host: parsed.hostname.toLowerCase(), path: decodeURIComponent(parsed.pathname).toLowerCase() };
  } catch {
    return { host: "", path: "" };
  }
}

/** Deterministic stage prior from the page URL and title; null when no rule matches. */
export function stagePrior(input: { url?: string | null; title?: string | null }): StagePrior | null {
  const { host, path } = pathOf(input.url);
  const title = (input.title ?? "").trim();
  // Address rules (host and path) are stronger evidence than title wording, so they all run
  // first; within each tier the first matching rule wins. The site root matches nothing.
  for (const tier of [["host", "path"], ["title"]] as const) {
    for (const rule of CI_STAGE_PRIOR_RULES) {
      if (!(tier as readonly string[]).includes(rule.on)) continue;
      const subject = rule.on === "host" ? host : rule.on === "path" ? path : title;
      if (subject && rule.pattern.test(subject)) {
        return {
          slug: rule.stage,
          ruleId: rule.id,
          rule: rule.description,
          confidence: rule.confidence,
          policyVersion: CI_STAGE_POLICY_VERSION,
        };
      }
    }
  }
  return null;
}

export interface ResolvedStage {
  slug: CiBuyingStageSlug;
  /** 0 to 1 */
  confidence: number;
  source: "stage_prior" | "stage_ai";
  agreement: "prior_only" | "ai_only" | "agree" | "disagree";
}

/**
 * Combines the prior and the AI result. The AI result carries a citation, so it names the
 * stage when both exist; disagreement lowers its confidence by the fixed penalty and the
 * prior stays visible next to it. With no AI result the prior classifies alone.
 */
export function resolveStage(
  prior: { slug: string; confidence: number } | null,
  ai: { slug: string; confidence: number } | null,
): ResolvedStage | null {
  const clamp = (value: number) => Math.min(1, Math.max(0, Math.round(value * 100) / 100));
  const validPrior = prior && isBuyingStageSlug(prior.slug) ? prior : null;
  const validAi = ai && isBuyingStageSlug(ai.slug) ? ai : null;
  if (validAi && validPrior) {
    if (validAi.slug === validPrior.slug) {
      return { slug: validAi.slug as CiBuyingStageSlug, confidence: clamp(Math.max(validAi.confidence, validPrior.confidence)), source: "stage_ai", agreement: "agree" };
    }
    return { slug: validAi.slug as CiBuyingStageSlug, confidence: clamp(validAi.confidence - CI_STAGE_DISAGREEMENT_PENALTY), source: "stage_ai", agreement: "disagree" };
  }
  if (validAi) return { slug: validAi.slug as CiBuyingStageSlug, confidence: clamp(validAi.confidence), source: "stage_ai", agreement: "ai_only" };
  if (validPrior) return { slug: validPrior.slug as CiBuyingStageSlug, confidence: clamp(validPrior.confidence), source: "stage_prior", agreement: "prior_only" };
  return null;
}
