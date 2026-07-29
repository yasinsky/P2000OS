import type { AiReasoningRouter } from "../ai-routing/router";
import {
  acquirePublicDocument,
  type AcquiredDocument,
  type FetchLike,
  SourceAcquisitionError,
} from "./collection";
import { normalizeEvidenceText } from "./content";
import type { EvidenceInsert } from "./repository";
import {
  CI_MODULE_ID,
  CI_PROFILE_SCAN_INSTRUCTION_VERSION,
  CI_PROFILE_SCAN_SCHEMA_VERSION,
  CI_PROFILE_SCAN_VERSION,
  type CiCompany,
  type CiCompanyFieldSuggestion,
  type CiCompanyProfile,
  type CiCompanyProfileField,
  type CiCompanyProfileScan,
  type CiProfileScanTrigger,
  CiValidationError,
} from "./types";
import {
  boundedText,
  companyProfile,
  mergeCompanyProfileSuggestion,
  normalizePublicUrl,
  normalizeSuggestionValue,
} from "./validation";

export const CI_PROFILE_SCAN_LIMITS = {
  maxRelevantPages: 5,
  maxDocuments: 6,
  maxConcurrentFetches: 2,
  maxInputCharsPerDocument: 40_000,
  maxTotalInputChars: 120_000,
} as const;

const candidateTerms = [
  "about",
  "company",
  "products",
  "product",
  "solutions",
  "solution",
  "platform",
  "contact",
] as const;

const socialHosts = [
  "linkedin.com",
  "x.com",
  "twitter.com",
  "facebook.com",
  "instagram.com",
  "youtube.com",
  "tiktok.com",
] as const;

const profileFields = new Set<CiCompanyProfileField>([
  "name",
  "websiteUrl",
  "legalEntities",
  "productUrls",
  "socialUrls",
  "notes",
]);

export interface ProfileScanCollectedDocument {
  requestedUrl: string;
  canonicalUrl: string;
  acquired: AcquiredDocument;
}

export interface ProfileScanCollectionResult {
  documents: ProfileScanCollectedDocument[];
  failures: Array<{ canonicalUrl: string; errorCode: string }>;
  detectedSocialUrls: string[];
}

export interface ProfileScanEvidenceDocument {
  id: string;
  canonicalUrl: string;
  title: string;
  normalizedContent: string;
}

export interface CompanyProfileScanRepository {
  getCompany(id: string): Promise<CiCompany | null>;
  getInitialCompanyProfileScan(companyId: string): Promise<CiCompanyProfileScan | null>;
  createCompanyProfileScanRun(scan: CiCompanyProfileScan): Promise<void>;
  updateCompanyProfileScanRun(
    scanId: string,
    update: {
      status: CiCompanyProfileScan["status"];
      taskId?: string | null;
      feedbackToken?: string | null;
      providerId?: string | null;
      modelId?: string | null;
      policyVersion?: string | null;
      safeErrorCode?: string | null;
      unresolvedReason?: string | null;
      completedAt?: string | null;
    },
  ): Promise<void>;
  addCompanyProfileScanEvidence(input: {
    scanId: string;
    evidenceId: string | null;
    canonicalUrl: string;
    collectionStatus: string;
    errorCode: string | null;
  }): Promise<void>;
  latestEvidenceForCanonicalUrl(
    companyId: string,
    canonicalUrl: string,
  ): Promise<{
    id: string;
    versionNumber: number;
    normalizedHash: string;
  } | null>;
  findEvidenceByHash(
    normalizedHash: string,
    excludeSourceId?: string,
  ): Promise<string | null>;
  insertEvidence(input: EvidenceInsert): Promise<void>;
  insertCompanyFieldSuggestions(
    suggestions: CiCompanyFieldSuggestion[],
  ): Promise<void>;
}

export function resolveCompanyProfileReview(
  profile: CiCompanyProfile,
  suggestions: CiCompanyFieldSuggestion[],
  rawDecisions: unknown,
) {
  const pending = suggestions.filter((item) => item.status === "pending");
  if (!Array.isArray(rawDecisions) || rawDecisions.length !== pending.length) {
    throw new CiValidationError(
      "Accept, edit, or reject every pending suggestion before applying.",
      "INCOMPLETE_PROFILE_REVIEW",
    );
  }
  const pendingById = new Map(pending.map((item) => [item.id, item]));
  const seen = new Set<string>();
  let after = profile;
  const decisions: Array<{
    suggestionId: string;
    status: "applied" | "edited" | "rejected";
    suggestedValue: string | string[];
    applied: boolean;
  }> = [];
  let edited = false;
  let accepted = 0;
  for (const rawDecision of rawDecisions) {
    if (!rawDecision || typeof rawDecision !== "object") {
      throw new CiValidationError("Every review decision must be an object.");
    }
    const decision = rawDecision as Record<string, unknown>;
    const suggestionId = boundedText(decision.suggestionId, "Suggestion", {
      required: true,
      max: 100,
    });
    const suggestion = pendingById.get(suggestionId);
    if (!suggestion || seen.has(suggestionId)) {
      throw new CiValidationError(
        "A review decision referenced an unknown or duplicate suggestion.",
        "INVALID_PROFILE_SUGGESTION",
      );
    }
    seen.add(suggestionId);
    if (
      decision.decision !== "accept" &&
      decision.decision !== "edit" &&
      decision.decision !== "reject"
    ) {
      throw new CiValidationError(
        "Each suggestion must be accepted, edited, or rejected.",
        "INVALID_PROFILE_REVIEW_DECISION",
      );
    }
    const value = decision.decision === "edit"
      ? normalizeSuggestionValue(suggestion.fieldName, decision.editedValue)
      : suggestion.suggestedValue;
    const applied = decision.decision !== "reject";
    if (applied) {
      after = mergeCompanyProfileSuggestion(
        after,
        suggestion.fieldName,
        suggestion.operation,
        value,
      );
      accepted += 1;
    }
    if (decision.decision === "edit") edited = true;
    decisions.push({
      suggestionId,
      status:
        decision.decision === "reject"
          ? "rejected"
          : decision.decision === "edit"
            ? "edited"
            : "applied",
      suggestedValue: value,
      applied,
    });
  }
  return {
    after,
    decisions,
    accepted,
    edited,
    reviewOutcome:
      accepted === 0
        ? "rejected" as const
        : edited
          ? "accepted_with_edits" as const
          : "accepted" as const,
  };
}

function hrefsFromHtml(html: string) {
  const hrefs: string[] = [];
  const pattern = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const match of html.matchAll(pattern)) {
    const href = match[1] ?? match[2] ?? match[3];
    if (href) hrefs.push(href);
  }
  return hrefs;
}

function isSocialHost(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^www\./, "");
  return socialHosts.some(
    (host) => normalized === host || normalized.endsWith(`.${host}`),
  );
}

function candidateScore(url: URL) {
  const path = `${url.pathname}${url.search}`.toLowerCase();
  return candidateTerms.reduce((score, term, index) => {
    if (!path.includes(term)) return score;
    const segment = new RegExp(`(?:^|[\\/_-])${term}(?:[\\/_-]|$)`).test(path);
    return score + (segment ? 200 : 100) - index;
  }, 0);
}

export function discoverCompanyProfileLinks(
  html: string,
  baseUrl: string,
  limit = CI_PROFILE_SCAN_LIMITS.maxRelevantPages,
) {
  const base = new URL(normalizePublicUrl(baseUrl));
  const candidates = new Map<string, { url: string; score: number }>();
  const social = new Set<string>();
  for (const href of hrefsFromHtml(html)) {
    let normalized: string;
    try {
      normalized = normalizePublicUrl(new URL(href, base).toString());
    } catch {
      continue;
    }
    const url = new URL(normalized);
    if (isSocialHost(url.hostname)) {
      social.add(normalized);
      continue;
    }
    if (url.hostname !== base.hostname) continue;
    if (url.pathname === base.pathname && url.search === base.search) continue;
    const score = candidateScore(url);
    if (score <= 0) continue;
    const previous = candidates.get(normalized);
    if (!previous || score > previous.score) {
      candidates.set(normalized, { url: normalized, score });
    }
  }
  return {
    pageUrls: [...candidates.values()]
      .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url))
      .slice(0, Math.min(CI_PROFILE_SCAN_LIMITS.maxRelevantPages, Math.max(0, limit)))
      .map((item) => item.url),
    socialUrls: [...social].sort(),
  };
}

export function buildCompanyProfileScanInput(
  documents: ProfileScanEvidenceDocument[],
) {
  let remaining = CI_PROFILE_SCAN_LIMITS.maxTotalInputChars;
  const bounded: ProfileScanEvidenceDocument[] = [];
  for (const document of documents.slice(0, CI_PROFILE_SCAN_LIMITS.maxDocuments)) {
    if (remaining <= 0) break;
    const text = document.normalizedContent.slice(
      0,
      Math.min(CI_PROFILE_SCAN_LIMITS.maxInputCharsPerDocument, remaining),
    );
    if (!text) continue;
    bounded.push({ ...document, normalizedContent: text });
    remaining -= text.length;
  }
  return bounded;
}

async function acquireOutcome(url: string, fetcher?: FetchLike) {
  try {
    return {
      status: "fulfilled" as const,
      url,
      acquired: await acquirePublicDocument(url, { fetcher }),
    };
  } catch (error) {
    return {
      status: "rejected" as const,
      url,
      errorCode:
        error instanceof SourceAcquisitionError
          ? error.code
          : "PROFILE_PAGE_FETCH_FAILED",
    };
  }
}

export async function collectCompanyProfileDocuments(
  websiteUrl: string,
  options: { fetcher?: FetchLike } = {},
): Promise<ProfileScanCollectionResult> {
  const homepageUrl = normalizePublicUrl(websiteUrl);
  const homepage = await acquireOutcome(homepageUrl, options.fetcher);
  if (homepage.status === "rejected") {
    throw new SourceAcquisitionError(
      "The configured company homepage could not be collected.",
      homepage.errorCode,
    );
  }
  const homepageCanonical = normalizePublicUrl(homepage.acquired.finalUrl);
  const discovered = discoverCompanyProfileLinks(
    homepage.acquired.originalContent,
    homepageCanonical,
  );
  const outcomes: Awaited<ReturnType<typeof acquireOutcome>>[] = [];
  for (
    let index = 0;
    index < discovered.pageUrls.length;
    index += CI_PROFILE_SCAN_LIMITS.maxConcurrentFetches
  ) {
    outcomes.push(...await Promise.all(
      discovered.pageUrls
        .slice(index, index + CI_PROFILE_SCAN_LIMITS.maxConcurrentFetches)
        .map((url) => acquireOutcome(url, options.fetcher)),
    ));
  }
  const documents: ProfileScanCollectedDocument[] = [{
    requestedUrl: homepageUrl,
    canonicalUrl: homepageCanonical,
    acquired: homepage.acquired,
  }];
  const failures: ProfileScanCollectionResult["failures"] = [];
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      failures.push({ canonicalUrl: outcome.url, errorCode: outcome.errorCode });
      continue;
    }
    const finalUrl = normalizePublicUrl(outcome.acquired.finalUrl);
    if (new URL(finalUrl).hostname !== new URL(homepageCanonical).hostname) {
      failures.push({
        canonicalUrl: outcome.url,
        errorCode: "CROSS_DOMAIN_REDIRECT",
      });
      continue;
    }
    documents.push({
      requestedUrl: outcome.url,
      canonicalUrl: finalUrl,
      acquired: outcome.acquired,
    });
  }
  return {
    documents: documents.slice(0, CI_PROFILE_SCAN_LIMITS.maxDocuments),
    failures,
    detectedSocialUrls: discovered.socialUrls,
  };
}

const evidenceReferenceSchema = {
  type: "object",
  required: ["evidenceId", "excerpt", "claim", "sourceUrl"],
  additionalProperties: false,
  properties: {
    evidenceId: { type: "string", minLength: 1, maxLength: 100 },
    excerpt: { type: "string", minLength: 1, maxLength: 1_000 },
    claim: { type: "string", minLength: 1, maxLength: 800 },
    sourceUrl: { type: "string", minLength: 1, maxLength: 2_000 },
  },
} as const;

export const ciCompanyProfileScanOutputSchema = {
  type: "object",
  required: ["suggestions"],
  additionalProperties: false,
  properties: {
    suggestions: {
      type: "array",
      maxItems: 18,
      items: {
        type: "object",
        required: [
          "fieldName",
          "suggestedValue",
          "operation",
          "confidence",
          "rationale",
          "evidenceReferences",
        ],
        additionalProperties: false,
        properties: {
          fieldName: { type: "string" },
          suggestedValue: {
            anyOf: [
              { type: "string" },
              {
                type: "array",
                minItems: 1,
                maxItems: 20,
                items: { type: "string" },
              },
            ],
          },
          operation: { type: "string", enum: ["fill", "add", "replace"] },
          confidence: { type: "number", minimum: 0, maximum: 100 },
          rationale: { type: "string", minLength: 1, maxLength: 500 },
          evidenceReferences: {
            type: "array",
            minItems: 1,
            maxItems: 8,
            items: evidenceReferenceSchema,
          },
        },
      },
    },
  },
} as const;

function suggestionIsNoop(
  profile: CiCompanyProfile,
  fieldName: CiCompanyProfileField,
  operation: "fill" | "add" | "replace",
  value: string | string[],
) {
  if (operation === "fill" && profile[fieldName]) return true;
  const current = profile[fieldName];
  if (Array.isArray(current)) {
    if (operation === "replace") {
      return (
        current.length === (value as string[]).length &&
        (value as string[]).every((item) => current.includes(item))
      );
    }
    return (value as string[]).every((item) => current.includes(item));
  }
  return current === value;
}

export function validateCompanyProfileScanOutput(
  value: unknown,
  profile: CiCompanyProfile,
  evidence: ProfileScanEvidenceDocument[],
  scanId: string,
  companyId: string,
  id: () => string,
  createdAt: string,
): CiCompanyFieldSuggestion[] | null {
  if (!value || typeof value !== "object") return null;
  const rawSuggestions = (value as Record<string, unknown>).suggestions;
  if (!Array.isArray(rawSuggestions) || rawSuggestions.length > 18) return null;
  const evidenceById = new Map(evidence.map((item) => [item.id, item]));
  const suggestions: CiCompanyFieldSuggestion[] = [];
  for (const raw of rawSuggestions) {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    if (
      typeof item.fieldName !== "string" ||
      !profileFields.has(item.fieldName as CiCompanyProfileField) ||
      (item.operation !== "fill" &&
        item.operation !== "add" &&
        item.operation !== "replace") ||
      !Number.isFinite(item.confidence) ||
      Number(item.confidence) < 0 ||
      Number(item.confidence) > 100
    ) {
      return null;
    }
    const fieldName = item.fieldName as CiCompanyProfileField;
    const operation = item.operation;
    const arrayField =
      fieldName === "legalEntities" ||
      fieldName === "productUrls" ||
      fieldName === "socialUrls";
    if (
      (!arrayField && operation === "add") ||
      (arrayField && operation === "fill")
    ) {
      return null;
    }
    let suggestedValue: string | string[];
    try {
      suggestedValue = normalizeSuggestionValue(fieldName, item.suggestedValue);
    } catch {
      return null;
    }
    let rationale: string;
    try {
      rationale = boundedText(item.rationale, "Suggestion rationale", {
        required: true,
        max: 500,
      });
    } catch {
      return null;
    }
    if (
      !Array.isArray(item.evidenceReferences) ||
      item.evidenceReferences.length < 1 ||
      item.evidenceReferences.length > 8
    ) {
      return null;
    }
    const references = [];
    for (const rawReference of item.evidenceReferences) {
      if (!rawReference || typeof rawReference !== "object") return null;
      const reference = rawReference as Record<string, unknown>;
      const document = typeof reference.evidenceId === "string"
        ? evidenceById.get(reference.evidenceId)
        : undefined;
      if (
        !document ||
        typeof reference.excerpt !== "string" ||
        typeof reference.claim !== "string" ||
        typeof reference.sourceUrl !== "string"
      ) {
        return null;
      }
      let sourceUrl: string;
      try {
        sourceUrl = normalizePublicUrl(reference.sourceUrl);
      } catch {
        return null;
      }
      if (sourceUrl !== document.canonicalUrl) return null;
      const excerpt = normalizeEvidenceText(reference.excerpt);
      if (
        !excerpt ||
        !normalizeEvidenceText(document.normalizedContent)
          .toLowerCase()
          .includes(excerpt.toLowerCase())
      ) {
        return null;
      }
      let claim: string;
      try {
        claim = boundedText(reference.claim, "Evidence claim", {
          required: true,
          max: 800,
        });
      } catch {
        return null;
      }
      references.push({
        evidenceId: document.id,
        excerpt,
        claim,
        sourceUrl,
      });
    }
    if (suggestionIsNoop(profile, fieldName, operation, suggestedValue)) continue;
    suggestions.push({
      id: id(),
      scanId,
      companyId,
      fieldName,
      operation,
      suggestedValue,
      confidence: Math.round(Number(item.confidence)),
      rationale,
      evidenceReferences: references,
      status: "pending",
      reviewedAt: null,
      appliedAt: null,
      createdAt,
    });
  }
  return suggestions;
}

async function persistProfileEvidence(
  repository: CompanyProfileScanRepository,
  company: CiCompany,
  scanId: string,
  document: ProfileScanCollectedDocument,
  now: string,
  id: () => string,
) {
  const latest = await repository.latestEvidenceForCanonicalUrl(
    company.id,
    document.canonicalUrl,
  );
  if (latest?.normalizedHash === document.acquired.normalizedHash) {
    return { evidenceId: latest.id, status: "reused" };
  }
  const evidenceId = id();
  const duplicateOfId = await repository.findEvidenceByHash(
    document.acquired.normalizedHash,
  );
  await repository.insertEvidence({
    id: evidenceId,
    companyId: company.id,
    sourceId: null,
    versionNumber: (latest?.versionNumber ?? 0) + 1,
    previousEvidenceId: latest?.id ?? null,
    duplicateOfId:
      duplicateOfId && duplicateOfId !== latest?.id ? duplicateOfId : null,
    originalUrl: document.requestedUrl,
    canonicalUrl: document.canonicalUrl,
    title: document.acquired.title,
    author: null,
    language: document.acquired.language,
    mediaType: document.acquired.contentType?.split(";")[0] ?? "text/html",
    publishedAt: null,
    retrievedAt: now,
    originalContent: document.acquired.originalContent,
    normalizedContent: document.acquired.normalizedContent,
    originalHash: document.acquired.originalHash,
    normalizedHash: document.acquired.normalizedHash,
    metadata: {
      acquisition: "company_profile_scan",
      company_profile_scan_id: scanId,
      http_status: document.acquired.httpStatus,
      requested_url: document.requestedUrl,
    },
  });
  return { evidenceId, status: latest ? "versioned" : "captured" };
}

export async function runCompanyProfileScan(
  companyId: string,
  trigger: CiProfileScanTrigger,
  dependencies: {
    repository?: CompanyProfileScanRepository;
    fetcher?: FetchLike;
    router?: AiReasoningRouter;
    now?: () => Date;
    id?: () => string;
  } = {},
) {
  const repository: CompanyProfileScanRepository =
    dependencies.repository ??
    (await import("./repository").then((module) => module.getCiRepository()))!;
  const company = await repository.getCompany(companyId);
  if (!company) {
    throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  }
  if (!company.websiteUrl) {
    throw new CiValidationError(
      "Add a valid public company website before scanning.",
      "COMPANY_WEBSITE_REQUIRED",
    );
  }
  normalizePublicUrl(company.websiteUrl);
  if (trigger === "initial") {
    const existing = await repository.getInitialCompanyProfileScan(companyId);
    if (existing) return { scan: existing, idempotent: true };
  }
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const startedAt = now().toISOString();
  const scanId = id();
  const scan: CiCompanyProfileScan = {
    id: scanId,
    companyId,
    trigger,
    status: "collecting",
    companyUpdatedAt: company.updatedAt,
    taskId: null,
    feedbackToken: null,
    providerId: null,
    modelId: null,
    policyVersion: null,
    instructionVersion: CI_PROFILE_SCAN_INSTRUCTION_VERSION,
    schemaVersion: CI_PROFILE_SCAN_SCHEMA_VERSION,
    scanVersion: CI_PROFILE_SCAN_VERSION,
    safeErrorCode: null,
    unresolvedReason: null,
    reviewOutcome: null,
    startedAt,
    completedAt: null,
    evidence: [],
    suggestions: [],
  };
  try {
    await repository.createCompanyProfileScanRun(scan);
  } catch (error) {
    if (
      trigger === "initial" &&
      error instanceof CiValidationError &&
      error.code === "COMPANY_PROFILE_SCAN_CONFLICT"
    ) {
      const existing = await repository.getInitialCompanyProfileScan(companyId);
      if (existing) return { scan: existing, idempotent: true };
    }
    throw error;
  }

  let collection: ProfileScanCollectionResult;
  try {
    collection = await collectCompanyProfileDocuments(company.websiteUrl, {
      fetcher: dependencies.fetcher,
    });
  } catch (error) {
    const code =
      error instanceof SourceAcquisitionError
        ? error.code
        : "PROFILE_COLLECTION_FAILED";
    await repository.addCompanyProfileScanEvidence({
      scanId,
      evidenceId: null,
      canonicalUrl: company.websiteUrl,
      collectionStatus: "failed",
      errorCode: code,
    });
    await repository.updateCompanyProfileScanRun(scanId, {
      status: "failed",
      safeErrorCode: code,
      unresolvedReason: "The configured homepage could not be collected.",
      completedAt: now().toISOString(),
    });
    return { scanId, status: "failed" as const, idempotent: false };
  }

  const evidenceDocuments: ProfileScanEvidenceDocument[] = [];
  try {
    for (const document of collection.documents) {
      const persisted = await persistProfileEvidence(
        repository,
        company,
        scanId,
        document,
        now().toISOString(),
        id,
      );
      await repository.addCompanyProfileScanEvidence({
        scanId,
        evidenceId: persisted.evidenceId,
        canonicalUrl: document.canonicalUrl,
        collectionStatus: persisted.status,
        errorCode: null,
      });
      evidenceDocuments.push({
        id: persisted.evidenceId,
        canonicalUrl: document.canonicalUrl,
        title: document.acquired.title,
        normalizedContent: document.acquired.normalizedContent,
      });
    }
    for (const failure of collection.failures) {
      await repository.addCompanyProfileScanEvidence({
        scanId,
        evidenceId: null,
        canonicalUrl: failure.canonicalUrl,
        collectionStatus: "failed",
        errorCode: failure.errorCode,
      });
    }
  } catch {
    await repository.updateCompanyProfileScanRun(scanId, {
      status: "failed",
      safeErrorCode: "PROFILE_EVIDENCE_PERSISTENCE_FAILED",
      unresolvedReason: "Collected profile material could not be persisted safely.",
      completedAt: now().toISOString(),
    });
    return { scanId, status: "failed" as const, idempotent: false };
  }
  await repository.updateCompanyProfileScanRun(scanId, { status: "analyzing" });

  const taskId = id();
  const workflowId = `ci-company-profile-${scanId}`;
  let result;
  try {
    const router: AiReasoningRouter =
      dependencies.router ??
      (await import("../ai-routing/service")
        .then((module) => module.getServerAiRouter()))!;
    result = await router.execute<
      Record<string, unknown>,
      { suggestions: unknown[] }
    >({
      taskId,
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      workflowId,
      workflowContext: {
        workflowId,
        stepName: "company-profile-extraction",
        stepNumber: 1,
        totalExpectedSteps: 1,
        workflowCostLimitUsd: 0.2,
      },
      taskKind: "extraction",
      input: {
        currentProfile: companyProfile(company),
        detectedSocialUrls: collection.detectedSocialUrls,
        evidence: buildCompanyProfileScanInput(evidenceDocuments).map((item) => ({
          evidenceId: item.id,
          sourceUrl: item.canonicalUrl,
          title: item.title,
          text: item.normalizedContent,
        })),
      },
      instructions: [
        "Suggest only evidence-backed additions or corrections to the supplied company profile.",
        "Allowed fieldName values are name, websiteUrl, legalEntities, productUrls, socialUrls, and notes (Context).",
        "Use add only for array fields. Use fill or replace for scalar fields.",
        "Do not repeat values already present in the current profile.",
        "Every suggestion must cite one or more supplied evidence records, copy an exact excerpt, and use that evidence record's source URL.",
        "Social URLs may be suggested when detected in collected pages, but social networks were not crawled.",
        "Return an empty suggestions array when the evidence does not support a change.",
        "Provide concise rationale only, never chain-of-thought.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema: ciCompanyProfileScanOutputSchema,
      qualityTier: "standard",
      latencyPreference: "background",
      dataSensitivity: "public",
      requiresJsonSchema: true,
      maxCostUsd: 0.2,
      maxLatencyMs: 30_000,
      validation: {
        schema: ciCompanyProfileScanOutputSchema,
        requiredFields: ["suggestions"],
        requireNonEmpty: true,
      },
      metadata: {
        company_id: company.id,
        scan_id: scanId,
        instruction_version: CI_PROFILE_SCAN_INSTRUCTION_VERSION,
        schema_version: CI_PROFILE_SCAN_SCHEMA_VERSION,
        scan_version: CI_PROFILE_SCAN_VERSION,
      },
    });
  } catch {
    await repository.updateCompanyProfileScanRun(scanId, {
      status: "unresolved",
      taskId,
      safeErrorCode: "PROFILE_ROUTING_FAILED",
      unresolvedReason: "The AI Reasoning Router could not complete the extraction task.",
      completedAt: now().toISOString(),
    });
    return { scanId, status: "unresolved" as const, idempotent: false };
  }

  const parsed =
    result.status === "completed" || result.status === "completed_with_warnings"
      ? validateCompanyProfileScanOutput(
          result.output,
          companyProfile(company),
          evidenceDocuments,
          scanId,
          company.id,
          id,
          now().toISOString(),
        )
      : null;
  if (!parsed) {
    await repository.updateCompanyProfileScanRun(scanId, {
      status: "unresolved",
      taskId: result.taskId,
      feedbackToken: result.feedbackToken ?? null,
      providerId: result.selectedProviderId ?? null,
      modelId: result.selectedModelId ?? null,
      policyVersion: result.routing.policyVersion,
      safeErrorCode:
        result.failureCode ??
        (result.status === "completed" ||
        result.status === "completed_with_warnings"
          ? "OUTPUT_PROFILE_VALIDATION_FAILED"
          : "PROFILE_EXTRACTION_UNRESOLVED"),
      unresolvedReason:
        result.status === "completed" ||
        result.status === "completed_with_warnings"
          ? "The extraction output did not pass deterministic evidence and profile validation."
          : result.unresolvedReason ?? "No eligible AI model could complete the extraction.",
      completedAt: now().toISOString(),
    });
    return { scanId, status: "unresolved" as const, idempotent: false };
  }
  await repository.insertCompanyFieldSuggestions(parsed);
  const status = parsed.length ? "pending_review" : "completed";
  await repository.updateCompanyProfileScanRun(scanId, {
    status,
    taskId: result.taskId,
    feedbackToken: result.feedbackToken ?? null,
    providerId: result.selectedProviderId ?? null,
    modelId: result.selectedModelId ?? null,
    policyVersion: result.routing.policyVersion,
    completedAt: parsed.length ? null : now().toISOString(),
  });
  return {
    scanId,
    status,
    suggestionCount: parsed.length,
    partialFailureCount: collection.failures.length,
    idempotent: false,
  };
}
