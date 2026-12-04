import type { AiReasoningRouter } from "../ai-routing/router";
import { explainProblem } from "../problem-hints";
import {
  auditDossierCitations,
  ciDossierProseSchema,
  composeDossier,
  CI_DOSSIER_COMPOSITION_VERSION,
  CI_DOSSIER_PROSE_INSTRUCTION_VERSION,
  CI_DOSSIER_PROSE_SCHEMA_VERSION,
  dossierSection,
  evidenceCitations,
  isSameMaterial,
  proseMaterial,
  renderDossierMarkdown,
  validateProseGroups,
  type ComposedDossier,
  type ComposedDossierSection,
  type DossierCitation,
  type DossierProseGroup,
  type ProseDropReason,
} from "./dossier-composition";
import type { D1DossierRepository, DossierCiRepository, StoredDossier } from "./dossier-repository";
import { markProcessed, type CiEvidenceProduct } from "./evidence-products";
import { CI_MODULE_ID, CiValidationError, type CiOperation } from "./types";

/**
 * Company dossier composition as a request-owned ci_operations entry
 * (operation type dossier_composition). Deterministic composition always runs;
 * AI prose is optional, per ready section, over accepted material only, and
 * every surviving sentence group cites ids from that material.
 */

export interface DossierOperationStore {
  createOperation(input: Omit<CiOperation, "companyName">): Promise<CiOperation>;
  getOperationByCorrelationKey(correlationKey: string): Promise<CiOperation | null>;
  updateOperation(operationId: string, update: Partial<Pick<CiOperation,
    "state" | "stage" | "completedUnits" | "totalUnits" | "message" | "safeErrorCode" | "retryable" | "startedAt" | "heartbeatAt" | "completedAt" | "resultRoute">>): Promise<unknown>;
  markEvidenceProcessed(evidenceIds: string[], product: CiEvidenceProduct, now: string): Promise<unknown>;
}

type FreshCompose = { operationId: string; dossierId: string; version: number; compositionMode: string; noMaterialChange: boolean; proseReport: DossierProseReport };

export type DossierComposeResult = {
  status: "not_started" | "running" | "stale" | "failed" | "succeeded";
  operationId: string | null; message: string; version?: number; noMaterialChange?: boolean;
};

export type SectionProseReport = {
  status: "ai" | "unresolved" | "skipped" | "reused";
  kept: number;
  dropped: Array<{ text: string; reason: ProseDropReason | "failed_audit" }>;
  taskId?: string | null;
  failureCode?: string | null;
  providerId?: string | null;
  modelId?: string | null;
};

export interface DossierProseReport {
  mode: "deterministic" | "ai_prose";
  reason: string | null;
  reusedFromVersion: number | null;
  sections: Record<string, SectionProseReport>;
  uncitedAfterValidation: number;
  rejectedCitations: number;
}

export class DossierService {
  private readonly ci: DossierCiRepository & DossierOperationStore;
  private readonly dossiers: D1DossierRepository;
  private readonly resolveRouter: (() => AiReasoningRouter) | null;
  private readonly now: () => Date;
  private readonly id: () => string;

  constructor(options: {
    ci: DossierCiRepository & DossierOperationStore;
    dossiers: D1DossierRepository;
    /** Lazily resolves the server router; null means no AI is attempted (deterministic dossier). */
    resolveRouter?: (() => AiReasoningRouter) | null;
    now?: () => Date;
    id?: () => string;
  }) {
    this.ci = options.ci;
    this.dossiers = options.dossiers;
    this.resolveRouter = options.resolveRouter ?? null;
    this.now = options.now ?? (() => new Date());
    this.id = options.id ?? (() => crypto.randomUUID());
  }

  /** Read the durable outcome of one request without composing or calling AI. */
  async composeResult(companyId: string, requestId: string): Promise<DossierComposeResult> {
    const operation = await this.ci.getOperationByCorrelationKey(`dossier-compose:${requestId}:${companyId}`);
    if (!operation || operation.companyId !== companyId || operation.operationType !== "dossier_composition") {
      return { status: "not_started", operationId: null, message: "No saved composition was found for this request." };
    }
    const working = operation.state === "running" || operation.state === "queued";
    if (working && this.now().getTime() - Date.parse(operation.heartbeatAt ?? operation.createdAt) >= 15 * 60_000) {
      return { status: "stale", operationId: operation.id, message: "Composition stopped reporting progress. Earlier versions are unchanged; compose again to retry." };
    }
    if (working) return { status: "running", operationId: operation.id, message: operation.message };
    if (operation.state !== "succeeded") return { status: "failed", operationId: operation.id, message: operation.message };
    const version = Number(/[?&]version=(\d+)/.exec(operation.resultRoute ?? "")?.[1]);
    const summary = Number.isInteger(version) ? (await this.dossiers.listDossiers(companyId)).find((item) => item.version === version) : undefined;
    return { status: "succeeded", operationId: operation.id, message: operation.message, version: summary?.version, noMaterialChange: summary?.noMaterialChange };
  }

  /** Compose, or join the composition already saved under this request ID; always answers with the durable outcome. */
  async composeRequest(companyId: string, requestId: string): Promise<DossierComposeResult> {
    const outcome = await this.run(companyId, { requestId });
    return outcome.replay ?? this.composeResult(companyId, requestId);
  }

  async compose(companyId: string, options: { initiator?: string } = {}) {
    const outcome = await this.run(companyId, options);
    if (!outcome.fresh) throw new Error("A composition without a request ID cannot be a replay.");
    return outcome.fresh;
  }

  private async run(companyId: string, options: { initiator?: string; requestId?: string }): Promise<{ fresh?: FreshCompose; replay?: DossierComposeResult }> {
    const company = await this.ci.getCompany(companyId);
    if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    if (company.status === "archived") {
      throw new CiValidationError(
        "Archived companies keep their dossiers read-only and are never recomposed. Restore the company first.",
        "DOSSIER_ARCHIVED_READ_ONLY",
        409,
      );
    }
    const operationId = this.id();
    const createdAt = this.now().toISOString();
    const created = await this.ci.createOperation({
      id: operationId,
      operationType: "dossier_composition",
      parentOperationId: null,
      correlationKey: options.requestId ? `dossier-compose:${options.requestId}:${companyId}` : null,
      retryOfId: null,
      companyId,
      sourceId: null,
      evidenceId: null,
      scanId: null,
      analysisId: null,
      proposalId: null,
      briefId: null,
      state: "running",
      stage: "collecting_inputs",
      completedUnits: 0,
      totalUnits: 3,
      message: "Collecting accepted material for the company dossier.",
      safeErrorCode: null,
      retryable: false,
      attemptCount: 1,
      initiator: options.initiator ?? "user",
      createdAt,
      startedAt: createdAt,
      heartbeatAt: createdAt,
      completedAt: null,
      resultRoute: `/competitive-intelligence/companies/${companyId}?tab=dossier`,
      resolvedByOperationId: null,
    });
    // The unique correlation key makes a replayed or simultaneous request share one composition.
    if (options.requestId && created.id !== operationId) return { replay: await this.composeResult(companyId, options.requestId) };
    try {
      const result = await this.performCompose(company.id, operationId);
      const completedAt = this.now().toISOString();
      await this.ci.updateOperation(operationId, {
        state: "succeeded",
        stage: "completed",
        completedUnits: 3,
        message: result.noMaterialChange
          ? `Dossier version ${result.version} is ready: no material change since the previous version.`
          : result.compositionMode === "ai_prose"
            ? `Dossier version ${result.version} is ready with cited prose.`
            : `Dossier version ${result.version} is ready as a deterministic dossier${result.proseReport.reason ? ` (${result.proseReport.reason})` : ""}.`,
        completedAt,
        heartbeatAt: completedAt,
        resultRoute: `/competitive-intelligence/companies/${companyId}?tab=dossier&version=${result.version}`,
      });
      return { fresh: { ...result, operationId } };
    } catch (error) {
      const completedAt = this.now().toISOString();
      await this.ci.updateOperation(operationId, {
        state: "failed",
        stage: "failed",
        message: "Dossier composition failed without changing evidence or earlier versions.",
        safeErrorCode: error instanceof CiValidationError ? error.code : "DOSSIER_COMPOSITION_FAILED",
        retryable: true,
        completedAt,
        heartbeatAt: completedAt,
      }).catch(() => undefined);
      throw error;
    }
  }

  private async performCompose(companyId: string, operationId: string) {
    const company = await this.ci.getCompany(companyId);
    if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    const now = this.now();
    const inputs = await this.dossiers.loadInputs(company);
    const composed = composeDossier(inputs, now);
    const previous = await this.dossiers.latest(companyId);
    const previousMaterial = previous?.inputs && typeof previous.inputs === "object" ? (previous.inputs as { material?: unknown }).material : null;
    const noMaterialChange = Boolean(previous) && isSameMaterial(previousMaterial, composed.material);
    await this.ci.updateOperation(operationId, {
      stage: "prose_synthesis",
      completedUnits: 1,
      message: "Composing cited prose for ready sections.",
      heartbeatAt: this.now().toISOString(),
    });
    const dossierId = this.id();
    const report = noMaterialChange && previous
      ? this.reusePreviousProse(composed, previous)
      : await this.synthesizeProse(composed, inputs.company.name, dossierId);
    // Defence in depth: anything the audit cannot resolve is removed before storing.
    for (const section of composed.sections) {
      const keep: DossierProseGroup[] = [];
      for (const group of section.prose) {
        const uncited = auditDossierCitations({ sections: [{ ...section, items: [], prose: [group] }], citations: composed.citations });
        if (uncited.length) report.sections[section.key]?.dropped.push({ text: group.text, reason: "failed_audit" });
        else keep.push(group);
      }
      section.prose = keep;
      if (!keep.length && section.proseMode === "ai") section.proseMode = "deterministic";
    }
    report.uncitedAfterValidation = auditDossierCitations(composed).length;
    const compositionMode = composed.sections.some((section) => section.prose.length) ? "ai_prose" : "deterministic";
    report.mode = compositionMode;
    const version = await this.dossiers.nextVersion(companyId);
    const composedAt = now.toISOString();
    const latestBrief = await this.dossiers.latestBrief(companyId);
    const markdown = renderDossierMarkdown({
      companyName: company.name,
      version,
      composedAt,
      compositionMode,
      noMaterialChange,
      companyStatus: company.status,
      latestBrief,
    }, composed);
    const citationRows = evidenceCitations(composed);
    const { valid, rejected } = await this.dossiers.validateEvidenceExcerpts(citationRows);
    report.rejectedCitations = rejected.length;
    const ai = Object.values(report.sections).find((entry) => entry.status === "ai");
    await this.dossiers.insertDossier({
      id: dossierId,
      companyId,
      version,
      title: `${company.name} company dossier`,
      markdown,
      compositionMode,
      composedAt,
      operationId,
      inputs: {
        compositionVersion: CI_DOSSIER_COMPOSITION_VERSION,
        proseSchemaVersion: CI_DOSSIER_PROSE_SCHEMA_VERSION,
        proseInstructionVersion: CI_DOSSIER_PROSE_INSTRUCTION_VERSION,
        material: composed.material,
        latestBriefId: latestBrief?.id ?? null,
      },
      noMaterialChange,
      supersedesId: previous?.id ?? null,
      companyStatus: company.status,
      proseReport: report as unknown as Record<string, unknown>,
      providerId: ai?.providerId ?? null,
      modelId: ai?.modelId ?? null,
      policyVersion: null,
      sections: composed.sections.map((section) => ({ ...section, citations: sectionCitations(section, composed.citations) })),
      evidence: valid,
    });
    await markProcessed(this.ci, valid.map((row) => row.evidenceId), { type: "dossier", id: dossierId }, now);
    return { dossierId, version, compositionMode, noMaterialChange, proseReport: report };
  }

  private reusePreviousProse(composed: ComposedDossier, previous: StoredDossier): DossierProseReport {
    const report: DossierProseReport = { mode: "deterministic", reason: null, reusedFromVersion: previous.version, sections: {}, uncitedAfterValidation: 0, rejectedCitations: 0 };
    for (const section of composed.sections) {
      const before = previous.sections.find((item) => item.key === section.key);
      if (!before?.prose.length || section.readiness !== "ready") continue;
      section.prose = before.prose.filter((group) => group.citations.every((key) => composed.citations[key]));
      section.proseMode = section.prose.length ? "ai" : "deterministic";
      report.sections[section.key] = { status: "reused", kept: section.prose.length, dropped: [] };
    }
    const reused = Object.keys(report.sections).length;
    report.reason = reused
      ? `No material change, so cited prose was carried over from version ${previous.version} without a new AI call`
      : `No material change since version ${previous.version}, so no AI call was made`;
    return report;
  }

  private async synthesizeProse(composed: ComposedDossier, companyName: string, dossierId: string): Promise<DossierProseReport> {
    const report: DossierProseReport = { mode: "deterministic", reason: null, reusedFromVersion: null, sections: {}, uncitedAfterValidation: 0, rejectedCitations: 0 };
    const eligible = composed.sections.filter((section) => dossierSection(section.key).prose && section.readiness === "ready" && section.items.length);
    if (!this.resolveRouter) {
      report.reason = "AI prose is not configured; structured lists only";
      for (const section of eligible) report.sections[section.key] = { status: "skipped", kept: 0, dropped: [] };
      return report;
    }
    let router: AiReasoningRouter;
    try {
      router = this.resolveRouter();
    } catch {
      report.reason = "No eligible model is available; structured lists only";
      for (const section of eligible) report.sections[section.key] = { status: "skipped", kept: 0, dropped: [] };
      return report;
    }
    const workflowId = `ci-dossier-${dossierId}`;
    const results = await Promise.all(eligible.map(async (section, index) => {
      const material = proseMaterial(section, composed.citations);
      const taskId = this.id();
      try {
        const result = await router.execute<Record<string, unknown>, unknown>({
          taskId,
          projectId: "pmm-os",
          moduleId: CI_MODULE_ID,
          workflowId,
          workflowContext: { workflowId, stepName: `dossier-${section.key}`, stepNumber: index + 1, totalExpectedSteps: eligible.length, workflowCostLimitUsd: 0.3 },
          taskKind: "research_synthesis",
          input: {
            company: companyName,
            section: { key: section.key, title: section.title, question: section.question, note: section.note },
            material,
          },
          instructions: [
            `Write a short, plain-language summary for the "${section.title}" section of a company dossier for a product marketing team.`,
            "Use only the supplied material. Do not add facts, numbers, names, dates or claims that are not in the material.",
            "Return up to four sentence groups. Each group is one to three sentences and lists in citations the exact material ids it relies on.",
            "Every group must cite at least one supplied id. Never invent an id. Prefer fewer, well-supported groups to coverage.",
            section.key === "promise" ? "This material is self-description: phrase it as what the company says or promises, never as verified fact." : "",
            "Write in English. No hidden reasoning or chain-of-thought.",
          ].filter(Boolean).join(" "),
          outputFormat: "structured",
          outputSchema: ciDossierProseSchema,
          qualityTier: "standard",
          expectedOutputTokens: 900,
          latencyPreference: "background",
          dataSensitivity: "public",
          requiresJsonSchema: true,
          maxCostUsd: 0.05,
          maxLatencyMs: 90_000,
          validation: {
            schema: ciDossierProseSchema,
            requiredFields: ["groups"],
            requireNonEmpty: true,
            customValidator: (output: unknown) => ({
              passed: validateProseGroups(output, material).kept.length > 0,
              message: "Each sentence group must cite only supplied material ids and state no numbers absent from that material.",
            }),
          },
          metadata: { dossier_id: dossierId, section_key: section.key, schema_version: CI_DOSSIER_PROSE_SCHEMA_VERSION, instruction_version: CI_DOSSIER_PROSE_INSTRUCTION_VERSION },
        });
        return { section, material, result, taskId };
      } catch (error) {
        return { section, material, result: null, taskId, error };
      }
    }));
    let noModel = false;
    let providerFailure: { code?: string; message?: string } | null = null;
    for (const { section, material, result, taskId } of results) {
      if (!result || (result.status !== "completed" && result.status !== "completed_with_warnings")) {
        if (result?.failureCode === "NO_ELIGIBLE_MODEL") noModel = true;
        else providerFailure ??= { code: result?.failureCode, message: result?.unresolvedReason };
        section.proseMode = "unresolved";
        report.sections[section.key] = { status: "unresolved", kept: 0, dropped: [], taskId, failureCode: result?.failureCode ?? "DOSSIER_PROSE_FAILED" };
        continue;
      }
      const { kept, dropped } = validateProseGroups(result.output, material);
      section.prose = kept;
      section.proseMode = kept.length ? "ai" : "unresolved";
      report.sections[section.key] = {
        status: kept.length ? "ai" : "unresolved",
        kept: kept.length,
        dropped,
        taskId: result.taskId,
        failureCode: kept.length ? null : "OUTPUT_CITATION_VALIDATION_FAILED",
        providerId: result.selectedProviderId ?? null,
        modelId: result.selectedModelId ?? null,
      };
    }
    if (noModel && !composed.sections.some((section) => section.prose.length)) {
      report.reason = "No eligible model is configured; structured lists only";
      // Without a model nothing was attempted for real: label sections deterministic, not failed.
      for (const section of eligible) section.proseMode = "deterministic";
    } else if (!composed.sections.some((section) => section.prose.length) && eligible.length) {
      // Name the real cause: a provider that failed is not a citation problem, and the next step differs.
      report.reason = providerFailure
        ? `${explainProblem(providerFailure)?.message ?? "The AI provider could not be used."} Structured lists only; no AI text was added.`
        : "AI prose did not pass citation validation; structured lists only";
    }
    return report;
  }
}

function sectionCitations(section: ComposedDossierSection, citations: Record<string, DossierCitation>) {
  const keys = new Set([...section.items.flatMap((item) => item.refs), ...section.prose.flatMap((group) => group.citations)]);
  for (const key of [...keys]) for (const ref of citations[key]?.evidence ?? []) keys.add(`evidence:${ref.evidenceId}`);
  return Object.fromEntries([...keys].filter((key) => citations[key]).map((key) => [key, citations[key]]));
}
