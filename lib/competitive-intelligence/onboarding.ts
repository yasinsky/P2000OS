import { candidateOwnership, refinedSourceClass, THIRD_PARTY_BY_NATURE } from "./candidate-identity";
import {
  discoverCompetitors,
  CI_COMPETITOR_DISCOVERY_VERSION,
  CI_COMPETITOR_SUGGESTION_CAP,
  type CiCompetitorDiscoveryDependencies,
  type CiCompetitorDiscoveryRun,
} from "./competitor-discovery";
import {
  CI_SOURCE_CLASS_LABELS,
  isManifestDecision,
  projectCoverage,
  type CiCompanyCoverage,
} from "./coverage";
import { recordDecision, type FeedbackSink } from "./feedback";
import type { CiCompetitorCandidate, D1OnboardingRepository } from "./onboarding-repository";
import { resolveOwnCompany, type OwnCompanyDependencies, type OwnCompanyResolution } from "./own-company";
import { normalizedOrganisationDomain } from "./recognition";
import {
  CI_SOURCE_CLASSES,
  CiValidationError,
  type CiCompany,
  type CiOperation,
  type CiSource,
  type CiSourceClass,
} from "./types";
import { boundedText } from "./validation";

/**
 * Own-company-first onboarding (PRD C, plan 5.C). Orchestrates existing pieces:
 * the create endpoint's service method, the initial scan, the source register, the
 * operations ledger and structured feedback. Every AI or search output is a
 * suggestion; nothing becomes a company or a monitored source without a click.
 */

export const ONBOARDING_STEPS = [
  { id: "own_company", label: "Your company" },
  { id: "sources", label: "Sources" },
  { id: "competitors", label: "Competitors" },
  { id: "validate", label: "Coverage" },
  { id: "contextualize", label: "Context" },
] as const;
export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number]["id"];

/** Source type for a source created from a class decision, so the register keeps its class (grades.ts). */
const SOURCE_TYPE_FOR_CLASS: Partial<Record<CiSourceClass, string>> = {
  blog: "blog",
  newsroom: "newsroom",
  release_notes: "release_notes",
  product_documentation: "documentation",
  support_site: "support",
  review_site: "reviews",
  public_newsletter: "newsletter",
  event_website: "event",
};

export interface OnboardingCheck {
  id: OnboardingStepId;
  label: string;
  met: boolean;
  /** Short status ("2 of 2 competitors"), or why the check cannot pass yet. */
  detail: string;
  /** True when the check cannot be evaluated in this deployment yet (timeline not shipped). */
  pending?: boolean;
  /** Optional checks are shown but never block completion (an empty Timeline is a valid outcome). */
  optional?: boolean;
}

export interface OnboardingStatus {
  checks: OnboardingCheck[];
  allMet: boolean;
  /** 1-based step to resume at: the first unmet check, or the last step when all pass. */
  resumeStep: number;
  completedAt: string | null;
  selfCompanyId: string | null;
  selfCompanyName: string | null;
  timelineAvailable: boolean;
}

type CiRepositoryPort = FeedbackSink & {
  listCompanies(options?: { includeArchived?: boolean; category?: CiCompany["category"] }): Promise<CiCompany[]>;
  getCompany(id: string): Promise<CiCompany | null>;
  listSources(companyId?: string, options?: { includeArchived?: boolean }): Promise<CiSource[]>;
  findCompanyDuplicate(input: { name: string; slug: string; websiteUrl: string | null }): Promise<{ id: string; name: string; status: string; websiteUrl: string | null } | null>;
  createOperation(input: Omit<CiOperation, "companyName">): Promise<CiOperation>;
  updateOperation(operationId: string, update: Partial<CiOperation>): Promise<unknown>;
};

type CiServicePort = {
  createCompany(input: Record<string, unknown>): Promise<CiCompany>;
  scanCompanyProfile(companyId: string, trigger: "initial" | "manual" | "bulk", input?: Record<string, unknown>): Promise<unknown>;
  createSource(companyId: string, input: Record<string, unknown>): Promise<unknown>;
  updateSourceRegister(sourceId: string, input: { monitoringState?: unknown; reason?: unknown }): Promise<unknown>;
};

export interface OnboardingServiceOptions {
  repository: CiRepositoryPort;
  service: CiServicePort;
  store: Pick<D1OnboardingRepository,
    | "listCompetitorCandidates" | "getCompetitorCandidate" | "upsertCompetitorCandidates" | "decideCompetitorCandidate"
    | "rescoreSuggestionsAfterFeedback" | "getDiscoveryDirection" | "saveDiscoveryDirection"
    | "listCoverageManifest" | "setManifestDecisionForClass" | "getOnboardingCounts" | "getOnboardingState" | "saveOnboardingState">;
  ownCompany: OwnCompanyDependencies;
  /** Built per run so the provider adapters can tag telemetry with the operation id. */
  discovery: (operationId: string) => CiCompetitorDiscoveryDependencies;
  now?: () => Date;
  id?: () => string;
}

export class OnboardingService {
  private readonly now: () => Date;
  private readonly id: () => string;

  constructor(private readonly options: OnboardingServiceOptions) {
    this.now = options.now ?? (() => new Date());
    this.id = options.id ?? (() => crypto.randomUUID());
  }

  /** Step 1. Proposes an identity; never saves. Also reports a tracked company with the same website. */
  async resolveOwnCompany(input: Record<string, unknown>): Promise<OwnCompanyResolution & {
    existingSelf: { id: string; name: string } | null;
    existingMatches: Array<{ domain: string; companyId: string; name: string; status: string }>;
  }> {
    const resolution = await resolveOwnCompany(input, this.options.ownCompany);
    const companies = await this.options.repository.listCompanies({ includeArchived: true });
    const self = companies.find((company) => company.isSelf && company.status === "active") ?? null;
    const existingMatches = resolution.proposals.flatMap((proposal) => {
      const match = companies.find((company) => normalizedOrganisationDomain(company.websiteUrl) === proposal.domain);
      return match ? [{ domain: proposal.domain, companyId: match.id, name: match.name, status: match.status }] : [];
    });
    return {
      ...resolution,
      existingSelf: self ? { id: self.id, name: self.name } : null,
      existingMatches,
    };
  }

  async coverage(): Promise<CiCompanyCoverage[]> {
    const [companies, sources, manifest] = await Promise.all([
      this.options.repository.listCompanies({ category: "competitor" }),
      this.options.repository.listSources(),
      this.options.store.listCoverageManifest(),
    ]);
    return projectCoverage({
      companies: companies.map((company) => ({ id: company.id, name: company.name, isSelf: company.isSelf, scanned: company.scanState !== "unscanned" })),
      manifest: manifest.flatMap((row) => {
        const url = row.finalUrl ?? row.requestedUrl;
        const sourceClass = refinedSourceClass(row.sourceClass, url);
        const company = companies.find((item) => item.id === row.companyId);
        const declared = company?.websiteUrl
          ? [company.websiteUrl, ...company.productUrls, ...company.socialUrls, ...sources.filter((source) => source.companyId === company.id).map((source) => source.canonicalUrl)]
          : null;
        // A third-party page must not mark a company's own class as found: it may be another organisation.
        if (declared && !THIRD_PARTY_BY_NATURE.includes(sourceClass) && candidateOwnership(url, declared) === "third_party") return [];
        return [{ ...row, sourceClass }];
      }),
      sources,
    });
  }

  /**
   * Step 2 decision for one source class: written onto the scan manifest and onto the
   * register of configured sources. Monitor on a found class with no source yet
   * creates the source from the best URL the scan captured.
   */
  async decideSourceClass(companyId: string, input: Record<string, unknown>) {
    const company = await this.options.repository.getCompany(companyId);
    if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    if (company.status !== "active") throw new CiValidationError("Archived companies are read-only.", "COMPANY_ARCHIVED", 409);
    const sourceClass = String(input.sourceClass ?? "") as CiSourceClass;
    if (!(CI_SOURCE_CLASSES as readonly string[]).includes(sourceClass)) {
      throw new CiValidationError("Choose a known source class.", "INVALID_SOURCE_CLASS");
    }
    const decision = input.decision;
    if (!isManifestDecision(decision)) {
      throw new CiValidationError("Decision must be monitor, collect_once, ignore or needs_manual_access.", "INVALID_SOURCE_DECISION");
    }
    const reason = boundedText(input.reason, "Reason", { max: 500 }) || null;
    const manualUrl = boundedText(input.url, "URL", { max: 2000 }) || null;
    if (manualUrl && decision !== "monitor") {
      throw new CiValidationError("A URL can only be added together with Monitor.", "INVALID_SOURCE_DECISION");
    }
    const cell = (await this.coverage()).find((item) => item.companyId === companyId)?.cells.find((item) => item.sourceClass === sourceClass);
    if (!cell || (!manualUrl && cell.state === "not_found" && !cell.sourceIds.length)) {
      throw new CiValidationError(
        `No ${CI_SOURCE_CLASS_LABELS[sourceClass].toLowerCase()} was found for ${company.name}. Add the source on the company page if you know where it is.`,
        "SOURCE_CLASS_NOT_FOUND",
        409,
      );
    }
    const manifestRows = await this.options.store.setManifestDecisionForClass(companyId, sourceClass, decision);
    for (const sourceId of cell.sourceIds) {
      await this.options.service.updateSourceRegister(sourceId, { monitoringState: decision, reason });
    }
    let createdSource = false;
    const monitorUrl = manualUrl ?? (cell.state === "found" ? cell.primaryUrl : null);
    if (decision === "monitor" && !cell.sourceIds.length && monitorUrl) {
      await this.options.service.createSource(companyId, {
        url: monitorUrl,
        label: `${CI_SOURCE_CLASS_LABELS[sourceClass]} · ${company.name}`,
        sourceType: SOURCE_TYPE_FOR_CLASS[sourceClass] ?? "website",
      });
      createdSource = true;
    }
    await recordDecision(this.options.repository, {
      entityType: "source_class",
      entityId: `${companyId}:${sourceClass}`,
      decision: decision === "ignore" ? "ignore" : "accept",
      reason,
      comment: `Source class ${sourceClass} → ${decision}`,
      pattern: { sourceClass, manifestDecision: decision, coverageState: cell.state, onboarding: true },
    }, { id: this.id, now: this.now });
    return { companyId, sourceClass, decision, manifestRows, sourcesUpdated: cell.sourceIds.length, createdSource };
  }

  /** Competitors the person names themselves: direction for discovery, at most five. */
  async saveSeeds(input: Record<string, unknown>) {
    const raw = Array.isArray(input.seeds) ? input.seeds : typeof input.seeds === "string" ? input.seeds.split(/[\n,;]/) : [];
    const seeds = [...new Map(raw.map((value) => String(value ?? "").trim().slice(0, 80)).filter(Boolean).map((seed) => [seed.toLowerCase(), seed])).values()].slice(0, 5);
    return this.options.store.saveDiscoveryDirection({ seeds }, this.now().toISOString());
  }

  /** Step 5 answer (regulated market or not) and, optionally, named competitors. */
  async saveDirection(input: Record<string, unknown>) {
    if (input.seeds !== undefined) await this.saveSeeds(input);
    if (typeof input.regulated === "boolean") {
      return this.options.store.saveDiscoveryDirection({ regulated: input.regulated }, this.now().toISOString());
    }
    return this.options.store.getDiscoveryDirection();
  }

  async discoveryDirection() {
    return this.options.store.getDiscoveryDirection();
  }

  /**
   * Step 3: one bounded discovery run, recorded as a competitor_discovery operation.
   * Earlier decisions steer it: dismissed candidates are negative examples, added and
   * named competitors define the category.
   */
  async discover(input: Record<string, unknown> = {}) {
    if (input.seeds !== undefined) await this.saveSeeds(input);
    const companies = await this.options.repository.listCompanies({ includeArchived: true });
    const self = companies.find((company) => company.isSelf && company.status === "active");
    if (!self) {
      throw new CiValidationError("Confirm your own company first; discovery searches for its competitors.", "OWN_COMPANY_REQUIRED", 409);
    }
    const createdAt = this.now().toISOString();
    const operation = await this.options.repository.createOperation({
      id: this.id(),
      operationType: "competitor_discovery",
      parentOperationId: null,
      correlationKey: null,
      retryOfId: null,
      companyId: self.id,
      sourceId: null,
      evidenceId: null,
      scanId: null,
      analysisId: null,
      proposalId: null,
      briefId: null,
      state: "running",
      stage: "searching",
      completedUnits: 0,
      totalUnits: 3,
      message: `Looking for competitors of ${self.name}.`,
      safeErrorCode: null,
      retryable: false,
      attemptCount: 1,
      initiator: "user",
      createdAt,
      startedAt: createdAt,
      heartbeatAt: createdAt,
      completedAt: null,
      resultRoute: "/onboarding?step=3",
      resolvedByOperationId: null,
    });
    let run: CiCompetitorDiscoveryRun;
    try {
      const [direction, known] = await Promise.all([
        this.options.store.getDiscoveryDirection(),
        this.options.store.listCompetitorCandidates(),
      ]);
      const dismissed = known.filter((candidate) => candidate.state === "ignored");
      const tracked = companies.filter((company) => !company.isSelf && company.status === "active" && company.category === "competitor");
      run = await discoverCompetitors(
        { name: self.name, websiteUrl: self.websiteUrl, description: self.notes },
        this.options.discovery(operation.id),
        {
          feedback: {
            dismissed: dismissed.map((candidate) => ({ name: candidate.name, domain: candidate.normalizedDomain })),
            accepted: tracked.map((company) => ({ name: company.name, domain: normalizedOrganisationDomain(company.websiteUrl) ?? "" })),
            seeds: direction.seeds,
          },
          dismissedCitationUrls: dismissed.flatMap((candidate) => candidate.citations.map((citation) => citation.url)),
        },
      );
      const { category, summary, audience, searchPhrases, source } = run.profile;
      await this.options.store.saveDiscoveryDirection({ profile: { category, summary, audience, searchPhrases, source } }, this.now().toISOString()).catch(() => undefined);
    } catch (error) {
      const completedAt = this.now().toISOString();
      await this.options.repository.updateOperation(operation.id, {
        state: "failed", stage: "failed", message: "Competitor discovery could not finish.",
        safeErrorCode: "COMPETITOR_DISCOVERY_FAILED", retryable: true, completedAt, heartbeatAt: completedAt,
      });
      throw error;
    }
    const companyByDomain = new Map<string, string>();
    for (const company of companies) {
      const domain = normalizedOrganisationDomain(company.websiteUrl);
      if (domain) companyByDomain.set(domain, company.id);
    }
    const stored = await this.options.store.upsertCompetitorCandidates(run.candidates, {
      operationId: operation.id,
      now: this.now().toISOString(),
      id: this.id,
      cap: CI_COMPETITOR_SUGGESTION_CAP,
      companyByDomain,
    });
    const suggestions = await this.options.store.listCompetitorCandidates({ states: ["suggested"] });
    const noProvider = !run.providerId;
    const completedAt = this.now().toISOString();
    const state: CiOperation["state"] = noProvider && !run.candidates.length ? "unresolved" : "succeeded";
    // Nothing new to offer: the person knows their market better than the search does, so ask.
    const needsManualInput = !suggestions.length || !stored.inserted && !stored.merged;
    const basis = run.profile.category ? ` for “${run.profile.category}”` : "";
    const message = noProvider
      ? run.candidates.length
        ? `No search provider is configured. ${run.candidates.length} competitor${run.candidates.length === 1 ? "" : "s"} came from your own website; add others manually.`
        : "No search provider is configured, so there are no suggestions. Add competitors manually."
      : !suggestions.length
        ? `No competitor could be recognised automatically${basis}. Name one to three competitors you already know and discovery will look for companies like them.`
        : `${suggestions.length} suggestion${suggestions.length === 1 ? "" : "s"}${basis} from ${run.queryCount} search${run.queryCount === 1 ? "" : "es"}${stored.inserted ? `, ${stored.inserted} new` : ", none new"}.`;
    await this.options.repository.updateOperation(operation.id, {
      state, stage: state, completedUnits: 3, message,
      safeErrorCode: state === "unresolved" ? "SEARCH_PROVIDER_NOT_CONFIGURED" : null,
      completedAt, heartbeatAt: completedAt,
    });
    return {
      operationId: operation.id,
      state,
      message,
      providerConfigured: !noProvider,
      providerId: run.providerId,
      queryCount: run.queryCount,
      queries: run.queries,
      pagesFetched: run.pagesFetched,
      methodsRun: run.methodsRun,
      methodsSkipped: run.methodsSkipped,
      unresolvedNames: run.unresolved,
      profile: run.profile,
      ranked: run.ranked,
      needsManualInput,
      stored,
      suggestions,
      version: CI_COMPETITOR_DISCOVERY_VERSION,
    };
  }

  async listCandidates() {
    return this.options.store.listCompetitorCandidates();
  }

  /** Add → the existing create path (portfolio cap enforced there), then Add & scan when asked. */
  async addCandidate(candidateId: string, input: Record<string, unknown> = {}) {
    const candidate = await this.requireCandidate(candidateId);
    if (candidate.state === "added" && candidate.companyId) {
      return { candidate, companyId: candidate.companyId, scan: null, alreadyAdded: true };
    }
    let companyId: string;
    try {
      const company = await this.options.service.createCompany({
        name: candidate.name,
        websiteUrl: candidate.websiteUrl,
        category: "competitor",
        recognitionState: "confirmed",
      });
      companyId = company.id;
    } catch (error) {
      // Matched by code, not instanceof: the create path may run in another module instance.
      const failure = error as { code?: unknown; details?: { existing?: { id: string } } } | null;
      const existing = failure?.code === "COMPANY_ALREADY_EXISTS" ? failure.details?.existing : undefined;
      if (!existing) throw error;
      companyId = existing.id;
    }
    const updated = await this.options.store.decideCompetitorCandidate(candidateId, { state: "added", companyId, now: this.now().toISOString() });
    await recordDecision(this.options.repository, {
      entityType: "competitor_candidate",
      entityId: candidateId,
      decision: "accept",
      comment: `Added ${candidate.name} (${candidate.normalizedDomain})`,
      policyVersions: { competitorDiscovery: CI_COMPETITOR_DISCOVERY_VERSION },
      pattern: { host: candidate.normalizedDomain, methods: candidate.methods.join(","), corroboration: candidate.corroboration, relevance: candidate.relevanceScore },
    }, { id: this.id, now: this.now });
    let scan: unknown = null;
    if (input.scan === true || input.scan === "true") {
      try {
        scan = await this.options.service.scanCompanyProfile(companyId, "initial");
      } catch (error) {
        scan = { status: "failed", error: error instanceof Error ? error.message : "The initial scan could not start." };
      }
    }
    return { candidate: updated, companyId, scan, alreadyAdded: false };
  }

  /** Ignore keeps the candidate (discovery feedback) and records why. */
  async ignoreCandidate(candidateId: string, input: Record<string, unknown> = {}) {
    const candidate = await this.requireCandidate(candidateId);
    if (candidate.state === "added") {
      throw new CiValidationError(`${candidate.name} is already tracked. Archive the company instead.`, "CANDIDATE_ALREADY_ADDED", 409);
    }
    const reason = boundedText(input.reason, "Reason", { max: 500 }) || null;
    const updated = await this.options.store.decideCompetitorCandidate(candidateId, { state: "ignored", now: this.now().toISOString() });
    await recordDecision(this.options.repository, {
      entityType: "competitor_candidate",
      entityId: candidateId,
      decision: "ignore",
      reason,
      comment: `Ignored ${candidate.name} (${candidate.normalizedDomain})`,
      policyVersions: { competitorDiscovery: CI_COMPETITOR_DISCOVERY_VERSION },
      pattern: { host: candidate.normalizedDomain, methods: candidate.methods.join(","), corroboration: candidate.corroboration },
    }, { id: this.id, now: this.now });
    // The dismissal re-ranks what is left, so the next candidate shown is a different kind of company.
    const rescored = await this.options.store.rescoreSuggestionsAfterFeedback().catch(() => 0);
    const remaining = (await this.options.store.listCompetitorCandidates({ states: ["suggested"] })).length;
    return { candidate: updated, rescored, remaining, needsManualInput: remaining === 0 };
  }

  /** Undo a dismissal: the candidate returns to the suggestions. */
  async restoreCandidate(candidateId: string) {
    const candidate = await this.requireCandidate(candidateId);
    if (candidate.state !== "ignored") return { candidate };
    const updated = await this.options.store.decideCompetitorCandidate(candidateId, { state: "suggested", now: this.now().toISOString() });
    return { candidate: updated };
  }

  /**
   * Bulk add from the checklist. Each candidate goes through the normal create path, so
   * the portfolio cap still applies; a failure on one never undoes the others. Scans are
   * started separately by the caller, in the background.
   */
  async addCandidates(candidateIds: unknown) {
    const ids = [...new Set(Array.isArray(candidateIds) ? candidateIds.map(String) : [])].slice(0, 20);
    if (!ids.length) throw new CiValidationError("Choose at least one candidate.", "CANDIDATE_SELECTION_REQUIRED");
    const added: Array<{ candidateId: string; companyId: string; name: string }> = [];
    const failed: Array<{ candidateId: string; name: string; error: string }> = [];
    for (const candidateId of ids) {
      try {
        const result = await this.addCandidate(candidateId);
        added.push({ candidateId, companyId: result.companyId, name: result.candidate?.name ?? "" });
      } catch (error) {
        const candidate = await this.options.store.getCompetitorCandidate(candidateId).catch(() => null);
        failed.push({ candidateId, name: candidate?.name ?? candidateId, error: error instanceof Error ? error.message : "Could not be added." });
      }
    }
    return { added, failed };
  }

  /** The five checks, recomputed from stored records on every call. */
  async status(): Promise<OnboardingStatus> {
    const [counts, state] = await Promise.all([
      this.options.store.getOnboardingCounts(),
      this.options.store.getOnboardingState().catch(() => null),
    ]);
    const checks: OnboardingCheck[] = [
      {
        id: "own_company",
        label: "Your company is set",
        met: Boolean(counts.selfCompanyId),
        detail: counts.selfCompanyName ? counts.selfCompanyName : "Not set yet",
      },
      {
        id: "sources",
        label: "At least one source class monitored",
        met: counts.monitoredSources > 0,
        detail: counts.monitoredSources ? `${counts.monitoredSources} monitored source${counts.monitoredSources === 1 ? "" : "s"}` : "Nothing monitored yet",
      },
      {
        id: "competitors",
        label: "At least two competitors",
        met: counts.activeCompetitors >= 2,
        detail: `${Math.min(counts.activeCompetitors, 2)} of 2 competitors${counts.activeCompetitors > 2 ? ` (${counts.activeCompetitors} tracked)` : ""}`,
      },
      {
        id: "validate",
        label: "First scan reviewed",
        met: counts.reviewedScans > 0,
        detail: counts.reviewedScans ? `${counts.reviewedScans} scan${counts.reviewedScans === 1 ? "" : "s"} reviewed` : counts.scans ? "A scan is waiting for your review" : "No scan yet",
      },
      counts.eventsTablePresent
        ? {
          id: "contextualize",
          label: "Timeline has at least one event",
          optional: true,
          met: counts.timelineEvents > 0,
          detail: counts.timelineEvents ? `${counts.timelineEvents} accepted event${counts.timelineEvents === 1 ? "" : "s"}` : "No accepted events yet",
        }
        : {
          id: "contextualize",
          label: "Timeline has at least one event",
          optional: true,
          met: false,
          pending: true,
          detail: "The event timeline is not available in this deployment yet. This check passes once it ships and an event is accepted.",
        },
    ];
    const allMet = checks.every((check) => check.optional || check.met);
    const firstUnmet = checks.findIndex((check) => !check.optional && !check.met);
    const resumeStep = firstUnmet === -1 ? ONBOARDING_STEPS.length : firstUnmet + 1;
    const steps = Object.fromEntries(checks.map((check) => [check.id, check.met]));
    let completedAt = state?.completedAt ?? null;
    const changed = !state || JSON.stringify(state.steps) !== JSON.stringify(steps) || (allMet && !completedAt);
    if (changed) {
      const now = this.now().toISOString();
      completedAt = completedAt ?? (allMet ? now : null);
      await this.options.store.saveOnboardingState({ steps, completedAt, now }).catch(() => undefined);
    }
    return {
      checks,
      allMet,
      resumeStep,
      completedAt,
      selfCompanyId: counts.selfCompanyId,
      selfCompanyName: counts.selfCompanyName,
      timelineAvailable: counts.eventsTablePresent,
    };
  }

  private async requireCandidate(id: string): Promise<CiCompetitorCandidate> {
    const candidate = await this.options.store.getCompetitorCandidate(id);
    if (!candidate) throw new CiValidationError("Candidate not found.", "CANDIDATE_NOT_FOUND", 404);
    return candidate;
  }
}
