import { CiValidationError } from "../types";
import { normalizePublicUrl } from "../validation";

/**
 * Documentation discovery (structure mapping and hypothesis loop). Shared types,
 * limits and URL/host rules. Pure: no I/O.
 */

export const DOC_DISCOVERY_VERSION = "1.0.0";
export const DOC_MAPPING_SCHEMA_VERSION = "ci_doc_mapping_v1";
export const DOC_HYPOTHESES_SCHEMA_VERSION = "ci_doc_hypotheses_v1";
export const DOC_VERDICT_SCHEMA_VERSION = "ci_doc_verdict_v1";

const DAY_MS = 24 * 60 * 60 * 1000;

export const DOC_LIMITS = {
  maxDepth: 2,
  maxNodes: 1_000,
  snippetChars: 200,
  minUsableNodes: 5,
  maxHypotheses: 8,
  maxCandidatesPerHypothesis: 5,
  maxCandidatesPerLoop: 30,
  maxManualLinks: 25,
  maxKnowledgeCandidates: 12,
  maxConcurrent: 2,
  minHostGapMs: 1_000,
  breakerThreshold: 3,
  breakerHoldMs: DAY_MS,
  hostDailyCeiling: 200,
  levelMemoryMs: 7 * DAY_MS,
  snapshotIntervalMs: DAY_MS,
  hypothesisExpiryMs: 30 * DAY_MS,
  aiAttempts: 2,
  stageBudgetMs: 240_000,
  strongConfidenceCap: 90,
  weakConfidenceCap: 60,
} as const;

export type CaptureProvider = "firecrawl" | "browserless";
export type TransportUsed = CaptureProvider | "direct";
export const CAPTURE_PROVIDERS: readonly CaptureProvider[] = ["firecrawl", "browserless"];

/** L0 standard render, L1 provider fallback, L2 stealth, L3 proxy + challenge solving. */
export type EscalationLevel = 0 | 1 | 2 | 3;

export type StructureSource = "sitemap" | "navigation" | "links" | "manual";
export type NodeKind = "category" | "section" | "article" | "link";
export type Completeness = "complete" | "truncated" | "insufficient" | "blocked";
export type HypothesisState =
  | "proposed" | "approved" | "testing" | "strong" | "weak" | "refuted"
  | "inconclusive" | "accepted" | "rejected" | "expired";
export type HypothesisOrigin = "ai" | "manual" | "deterministic";
export type Verdict = "strong" | "weak" | "refuted" | "inconclusive";
export type PageOrigin = "hypothesis" | "manual";

export interface StructureNode {
  id: string;
  snapshotId: string;
  normalizedUrl: string;
  title: string;
  parentNodeId: string | null;
  depth: 0 | 1 | 2;
  kind: NodeKind;
  snippet: string;
  lastModified: string | null;
  navPath: string;
}

export interface StructureSnapshot {
  id: string;
  companyId: string;
  rootUrl: string;
  sourceId: string | null;
  transport: TransportUsed;
  structureSource: StructureSource;
  nodeCount: number;
  completeness: Completeness;
  completenessReason: string;
  parentSnapshotId: string | null;
  operationId: string | null;
  droppedCount: number;
  createdAt: string;
}

export class DocDiscoveryError extends CiValidationError {
  constructor(message: string, code: string, status = 400) {
    super(message, code, status);
    this.name = "DocDiscoveryError";
  }
}

// Registrable-domain rule without a bundled public-suffix list: the common
// multi-label suffixes are listed, every other suffix is a single label.
const MULTI_LABEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "ltd.uk", "plc.uk", "me.uk", "net.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au", "co.nz", "org.nz", "net.nz",
  "co.jp", "or.jp", "ne.jp", "ac.jp", "com.br", "net.br", "org.br", "com.cn",
  "net.cn", "org.cn", "co.in", "net.in", "org.in", "co.za", "org.za", "com.mx",
  "com.ar", "com.tr", "com.sg", "com.hk", "com.tw", "co.kr", "co.il", "com.pl",
  "co.id", "com.my", "com.ua", "com.ru",
]);

export function registrableDomain(hostname: string): string {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  return MULTI_LABEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join(".") : lastTwo;
}

export function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase().replace(/\.$/, "");
}

export interface RelatedHostContext {
  /** Registrable domain (or any host) of the company's website. */
  companyDomain: string;
  /** Reviewer-declared registrable domains or hosts that belong to the company. */
  declaredHosts?: readonly string[];
}

export type RelatedHostVerdict =
  | { related: true; via: "company_domain" | "declared" }
  | { related: false };

/**
 * Q3: the company's registrable domain (subdomains included) is accepted; any other
 * registrable domain needs an explicit reviewer declaration.
 */
export function relatedHostVerdict(host: string, context: RelatedHostContext): RelatedHostVerdict {
  const registrable = registrableDomain(host);
  if (registrable === registrableDomain(context.companyDomain)) return { related: true, via: "company_domain" };
  for (const declared of context.declaredHosts ?? []) {
    const value = declared.trim().toLowerCase();
    if (value === host.toLowerCase() || registrableDomain(value) === registrable) return { related: true, via: "declared" };
  }
  return { related: false };
}

/** Normalises through the shared collector validation (scheme, SSRF, tracking params). */
export function normalizeNodeUrl(input: string): string {
  const normalized = new URL(normalizePublicUrl(input));
  if (normalized.pathname.length > 1 && normalized.pathname.endsWith("/")) {
    normalized.pathname = normalized.pathname.replace(/\/+$/, "");
  }
  return normalized.toString();
}

const TOKEN_QUERY = /([?&](?:token|api[_-]?key|apikey|key|access_token)=)[^&\s"'<>]*/gi;

/** Removes provider credentials from any string bound for logs, manifests, errors or telemetry. */
export function redactSecrets(value: string, secrets: readonly (string | undefined | null)[] = []): string {
  let out = value.replace(TOKEN_QUERY, "$1[redacted]");
  for (const secret of secrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join("[redacted]");
  }
  return out;
}

export function clampSnippet(text: string | null | undefined): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length <= DOC_LIMITS.snippetChars ? flat : `${flat.slice(0, DOC_LIMITS.snippetChars - 1)}…`;
}
