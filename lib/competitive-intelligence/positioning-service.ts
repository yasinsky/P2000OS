import type { AiReasoningRouter } from "../ai-routing/router";
import { normalisePercent } from "../context-manual";
import { buildDecisionRecord } from "./feedback";
import {
  CANDIDATE_AXIS_PREFIX,
  CI_POSITIONING_MAX_SIGNALS_PER_COMPANY,
  CI_POSITIONING_POLICY_VERSION,
  CI_POSITIONING_SCHEMA_VERSION,
  assessCompany,
  scoreCompanyPositioning,
  signalFingerprint,
  suggestAxisCandidates,
  type AxisCandidateResult,
  type CompanyEligibility,
  type PositioningAxisDef,
} from "./positioning";
import type { D1PositioningRepository, PositioningProposal } from "./positioning-repository";
import type { D1CompetitiveIntelligenceRepository } from "./repository";
import type { StoredSignal } from "./signals-repository";
import { CI_REJECTION_REASONS, CiValidationError, type CiOperation } from "./types";

/**
 * Positioning workflow: axis choice, the scoring run as a durable operation, and the
 * accept / adjust / reject decision per company. Suggestions never touch placements until
 * a person decides; every decision writes a feedback event with the policy versions.
 */

const REJECTION_CODES = new Set<string>(CI_REJECTION_REASONS.map(([slug]) => slug));

export interface PositioningCompanyState {
  id: string;
  name: string;
  isSelf: boolean;
  eligibleSignalCount: number;
  axes: CompanyEligibility["axes"];
  proposals: Array<{
    id: string;
    axisSlug: string;
    score: number;
    confidence: number;
    rationale: string;
    state: PositioningProposal["state"];
    stale: boolean;
    signals: Array<{ id: string; statement: string; claimType: 2 | 3 }>;
  }>;
}

export interface PositioningState {
  axes: PositioningAxisDef[];
  selection: { x: PositioningAxisDef | null; y: PositioningAxisDef | null };
  candidates: AxisCandidateResult;
  companies: PositioningCompanyState[];
  mapKey: string;
}

export class PositioningService {
  private readonly now: () => Date;
  private readonly id: () => string;

  constructor(private readonly deps: {
    repository: D1CompetitiveIntelligenceRepository;
    positioning: D1PositioningRepository;
    router?: AiReasoningRouter;
    now?: () => Date;
    id?: () => string;
  }) {
    this.now = deps.now ?? (() => new Date());
    this.id = deps.id ?? (() => crypto.randomUUID());
  }

  /** Active competitors and Self. Regulators and archived companies are not positioned. */
  private async mapCompanies(companyIds?: string[]) {
    const companies = (await this.deps.repository.listCompanies({ includeArchived: false })).filter((company) => company.category === "competitor");
    if (companyIds?.some((id) => !companies.some((company) => company.id === id))) throw new CiValidationError("The selected companies changed. Reload the map.", "POSITIONING_SCOPE_INVALID", 409);
    return companyIds ? companies.filter((company) => companyIds.includes(company.id)) : companies;
  }

  private async signalsFor(companyId: string) {
    return this.deps.repository.signals.listSignals({ companyId, limit: 200 });
  }

  /** The signals one scoring run would send; the proposal fingerprint covers exactly these. */
  private scoringInputs(signals: StoredSignal[], axes: PositioningAxisDef[]) {
    const { eligible } = assessCompany(signals, axes);
    return eligible.slice(0, CI_POSITIONING_MAX_SIGNALS_PER_COMPANY);
  }

  async state(companyIds?: string[]): Promise<PositioningState> {
    const { positioning } = this.deps;
    const [defs, companies, map] = await Promise.all([positioning.listAxisDefs(), this.mapCompanies(companyIds), this.deps.repository.getPositioningAxes()]);
    const selection = map;
    const signalSets = await Promise.all(companies.map(async (company) => [company.id, await this.signalsFor(company.id)] as const));
    const signalsByCompany = new Map(signalSets);
    const candidates = suggestAxisCandidates(signalSets.flatMap(([, signals]) => signals), this.now());
    const bySlug = new Map(defs.map((def) => [def.slug, def]));
    const x = selection.xSlug ? bySlug.get(selection.xSlug) ?? null : null;
    const y = selection.ySlug ? bySlug.get(selection.ySlug) ?? null : null;
    const chosen = [x, y].filter((def): def is PositioningAxisDef => Boolean(def));
    const proposals = await positioning.listLatestProposals(companies.map((company) => company.id), chosen.map((def) => def.slug));
    return {
      axes: defs,
      mapKey: map.mapKey,
      selection: { x, y },
      candidates,
      companies: companies
        .sort((left, right) => Number(right.isSelf) - Number(left.isSelf) || left.name.localeCompare(right.name))
        .map((company) => {
          const signals = signalsByCompany.get(company.id) ?? [];
          const assessment = assessCompany(signals, chosen);
          const fingerprint = signalFingerprint(this.scoringInputs(signals, chosen));
          const known = new Map(signals.map((signal) => [signal.id, signal]));
          return {
            id: company.id,
            name: company.name,
            isSelf: company.isSelf,
            eligibleSignalCount: assessment.eligible.length,
            axes: assessment.axes,
            proposals: proposals.filter((proposal) => proposal.companyId === company.id).map((proposal) => ({
              id: proposal.id,
              axisSlug: proposal.axisSlug,
              score: proposal.score,
              confidence: proposal.confidence,
              rationale: proposal.rationale,
              state: proposal.state,
              stale: proposal.fingerprint !== fingerprint || proposal.rubricVersion !== bySlug.get(proposal.axisSlug)?.rubricVersion,
              signals: proposal.signalIds.flatMap((id) => {
                const signal = known.get(id);
                return signal && (signal.claimType === 2 || signal.claimType === 3) ? [{ id, statement: signal.statement, claimType: signal.claimType }] : [];
              }),
            })),
          };
        }),
    };
  }

  /** Picks the two axes for the map. A topic axis must currently be a suggested candidate. */
  async selectAxes(body: Record<string, unknown>) {
    if (body.confirmReset !== true || typeof body.mapKey !== "string") throw new CiValidationError("Confirm that changing axes clears every company placement, including outside this scope.", "POSITIONING_RESET_REQUIRED", 409);
    const xSlug = typeof body.xSlug === "string" ? body.xSlug : "";
    const ySlug = typeof body.ySlug === "string" ? body.ySlug : "";
    if (!xSlug || !ySlug || xSlug === ySlug) throw new CiValidationError("Choose two different axes.", "POSITIONING_AXES_INVALID", 400);
    const defs = await this.deps.positioning.listAxisDefs();
    const ids = body.companyIds;
    if (ids !== undefined && (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === "string"))) throw new CiValidationError("Choose valid companies for topic axes.", "POSITIONING_SCOPE_INVALID", 400);
    const signals = (await Promise.all((await this.mapCompanies(ids)).map((company) => this.signalsFor(company.id)))).flat();
    const { candidates } = suggestAxisCandidates(signals, this.now());
    const resolve = (slug: string) => {
      const stored = defs.find((def) => def.slug === slug);
      if (stored) return stored;
      if (slug.startsWith(CANDIDATE_AXIS_PREFIX)) return candidates.find((candidate) => candidate.def.slug === slug)?.def ?? null;
      return null;
    };
    const x = resolve(xSlug);
    const y = resolve(ySlug);
    if (!x || !y) throw new CiValidationError("That axis is not available. Topic axes need to be suggested first.", "POSITIONING_AXIS_UNKNOWN", 400);
    const at = this.now().toISOString();
    for (const def of [x, y]) if (def.kind === "candidate") await this.deps.positioning.upsertCandidateDef(def, at);
    await this.deps.repository.savePositioningAxes(x.label, y.label, at, body.mapKey, { xSlug, ySlug });
    return { xSlug, ySlug };
  }

  private async operation(message: string) {
    const createdAt = this.now().toISOString();
    return this.deps.repository.createOperation({
      id: this.id(), operationType: "positioning_scoring", parentOperationId: null, correlationKey: null, retryOfId: null,
      companyId: null, sourceId: null, evidenceId: null, scanId: null, analysisId: null, proposalId: null, briefId: null,
      state: "running", stage: "positioning_scoring", completedUnits: 0, totalUnits: 1, message, safeErrorCode: null, retryable: false,
      attemptCount: 0, initiator: "user", createdAt, startedAt: createdAt, heartbeatAt: createdAt, completedAt: null,
      resultRoute: "/context", resolvedByOperationId: null,
    } satisfies Omit<CiOperation, "companyName">);
  }

  private async finish(operationId: string, update: Partial<CiOperation> & { state: CiOperation["state"]; message: string }) {
    const at = this.now().toISOString();
    await this.deps.repository.updateOperation(operationId, { completedUnits: 1, stage: update.stage ?? update.state, completedAt: at, heartbeatAt: at, ...update });
  }

  /** Scores the selected active competitors that have enough signals on the chosen axes. */
  async suggest(companyIds?: string[], expectedMapKey?: string) {
    const { positioning } = this.deps;
    const [defs, companies] = await Promise.all([positioning.listAxisDefs(), this.mapCompanies(companyIds)]);
    const map = await this.deps.repository.getPositioningAxes();
    const selection = map;
    if (expectedMapKey && expectedMapKey !== map.mapKey) throw new CiValidationError("The map axes changed. Reload before requesting suggestions.", "POSITIONING_MAP_CHANGED", 409);
    if (!companies.length) throw new CiValidationError("Select at least one active competitor.", "POSITIONING_SCOPE_EMPTY", 400);
    const chosen = [selection.xSlug, selection.ySlug].map((slug) => defs.find((def) => def.slug === slug)).filter((def): def is PositioningAxisDef => Boolean(def));
    if (chosen.length < 2) throw new CiValidationError("Choose the two axes first.", "POSITIONING_AXES_NOT_SELECTED", 409);
    const operation = await this.operation("Placing companies on the selected axes from their accepted signals.");
    let proposed = 0;
    let unscorable = 0;
    let unresolvedReason: string | null = null;
    let dropped = 0;
    try {
      for (const company of companies) {
        const signals = await this.signalsFor(company.id);
        const assessment = assessCompany(signals, chosen);
        const scorable = chosen.filter((axis) => assessment.axes.find((item) => item.slug === axis.slug)?.scorable);
        if (!scorable.length) { unscorable += 1; continue; }
        const inputs = this.scoringInputs(signals, chosen);
        const result = await scoreCompanyPositioning({ company, axes: scorable, signals: inputs, operationId: operation.id, router: this.deps.router, id: this.id });
        if (result.status === "unresolved") { unresolvedReason = result.reason; break; }
        dropped += result.rejections.length;
        const fingerprint = signalFingerprint(inputs);
        const createdAt = this.now().toISOString();
        if ((await this.deps.repository.getPositioningAxes()).mapKey !== map.mapKey) {
          await this.finish(operation.id, { state: "unresolved", message: "Axes changed during scoring. Reload and request suggestions for the current axes.", safeErrorCode: "POSITIONING_MAP_CHANGED", retryable: true });
          return { operationId: operation.id, status: "unresolved" as const, reason: "Axes changed during scoring.", proposed: 0, unscorable };
        }
        await positioning.insertProposals(result.scores.map((score) => ({
          id: this.id(), companyId: company.id, axisSlug: score.axis, score: score.score, confidence: score.confidence,
          rationale: score.rationale, signalIds: score.signalIds, fingerprint, operationId: operation.id, taskId: result.taskId,
          providerId: result.providerId, modelId: result.modelId, schemaVersion: CI_POSITIONING_SCHEMA_VERSION,
          policyVersion: CI_POSITIONING_POLICY_VERSION, rubricVersion: chosen.find((axis) => axis.slug === score.axis)?.rubricVersion ?? "",
          createdAt,
        })), map.mapKey);
        proposed += result.scores.length;
      }
    } catch (error) {
      await this.finish(operation.id, { state: "failed", message: error instanceof CiValidationError ? error.message : "Positioning scoring could not be saved. Inspect this operation and retry.", safeErrorCode: error instanceof CiValidationError ? error.code : "POSITIONING_SAVE_FAILED", retryable: true });
      throw error;
    }
    if (unresolvedReason && !proposed) {
      await this.finish(operation.id, { state: "unresolved", stage: "positioning_scoring", message: unresolvedReason, safeErrorCode: "POSITIONING_UNRESOLVED", retryable: true });
      return { operationId: operation.id, status: "unresolved" as const, reason: unresolvedReason, proposed: 0, unscorable };
    }
    const note = `${unscorable ? ` ${unscorable} compan${unscorable === 1 ? "y has" : "ies have"} too few signals.` : ""}${dropped ? ` ${dropped} dropped for missing or unknown citations.` : ""}${unresolvedReason ? " The run stopped early: no model was available." : ""}`;
    await this.finish(operation.id, { state: "succeeded", stage: proposed ? "proposed" : "none", message: `${proposed} axis score${proposed === 1 ? "" : "s"} proposed for review.${note}` });
    return { operationId: operation.id, status: "proposed" as const, proposed, unscorable, dropped };
  }

  /** accept: use the suggested point; adjust: the person's point, suggestion kept; reject: needs a reason. */
  async decide(companyId: string, body: Record<string, unknown>) {
    const { positioning, repository } = this.deps;
    const decision = body.decision === "accept" || body.decision === "adjust" || body.decision === "reject" ? body.decision : null;
    if (!decision) throw new CiValidationError("Decision must be accept, adjust or reject.", "POSITIONING_DECISION_INVALID", 400);
    const map = await repository.getPositioningAxes();
    const selection = map;
    if (body.mapKey !== map.mapKey) throw new CiValidationError("The map axes changed. Reload before reviewing suggestions.", "POSITIONING_MAP_CHANGED", 409);
    if (!selection.xSlug || !selection.ySlug) throw new CiValidationError("Choose the two axes first.", "POSITIONING_AXES_NOT_SELECTED", 409);
    const company = (await this.mapCompanies()).find((item) => item.id === companyId);
    if (!company) throw new CiValidationError("Company not found.", "POSITIONING_COMPANY_NOT_FOUND", 404);
    const latest = await positioning.listLatestProposals([companyId], [selection.xSlug, selection.ySlug]);
    const xProposal = latest.find((item) => item.axisSlug === selection.xSlug && item.state === "proposed");
    const yProposal = latest.find((item) => item.axisSlug === selection.ySlug && item.state === "proposed");
    const pending = [xProposal, yProposal].filter((item): item is PositioningProposal => Boolean(item));
    if (!pending.length) throw new CiValidationError("There is no pending suggestion for this company.", "POSITIONING_NOT_PENDING", 409);
    const proposalIds = body.proposalIds;
    if (!Array.isArray(proposalIds) || proposalIds.length !== pending.length || pending.some((proposal) => !proposalIds.includes(proposal.id))) throw new CiValidationError("The pending suggestions changed. Reload before reviewing.", "POSITIONING_REVIEW_CONFLICT", 409);
    if (decision !== "reject") {
      const defs = await positioning.listAxisDefs();
      const chosen = [selection.xSlug, selection.ySlug].flatMap((slug) => defs.filter((def) => def.slug === slug));
      const fingerprint = signalFingerprint(this.scoringInputs(await this.signalsFor(companyId), chosen));
      if (pending.some((proposal) => proposal.fingerprint !== fingerprint || proposal.rubricVersion !== defs.find((def) => def.slug === proposal.axisSlug)?.rubricVersion)) throw new CiValidationError("The supporting Signals or rubric changed. Request fresh suggestions before accepting or adjusting.", "POSITIONING_STALE", 409);
    }
    const reviewedAt = this.now().toISOString();
    const reasonCode = typeof body.reasonCode === "string" ? body.reasonCode : null;
    let point: { x: number; y: number } | null = null;
    if (decision === "accept") {
      if (!xProposal || !yProposal) throw new CiValidationError("Both axes need a suggestion to accept a position. Adjust it by hand instead.", "POSITIONING_INCOMPLETE", 409);
      point = { x: xProposal.score, y: yProposal.score };
    } else if (decision === "adjust") {
      const x = normalisePercent(body.x);
      const y = normalisePercent(body.y);
      if (x === null || y === null) throw new CiValidationError("Give the position as two numbers from 0 to 100.", "POSITIONING_PLACEMENT_INVALID", 400);
      point = { x, y };
    } else if (!REJECTION_CODES.has(reasonCode ?? "")) {
      throw new CiValidationError("Choose a rejection reason from the list.", "POSITIONING_REJECTION_REASON_INVALID", 400);
    }
    const state = decision === "accept" ? "accepted" : decision === "adjust" ? "adjusted" : "rejected";
    const feedback = repository.prepareFeedback(buildDecisionRecord({
      entityType: "positioning", entityId: pending[0]!.id, taskId: pending[0]!.taskId || null,
      decision: decision === "accept" ? "accept" : decision === "adjust" ? "edit" : "reject",
      reason: decision === "reject" ? reasonCode : null,
      policyVersions: { positioning: CI_POSITIONING_POLICY_VERSION, positioningSchema: CI_POSITIONING_SCHEMA_VERSION },
      pattern: { providerId: pending[0]!.providerId, modelId: pending[0]!.modelId, axis: `${selection.xSlug}|${selection.ySlug}` },
    }, { id: this.id(), createdAt: reviewedAt }), pending.length);
    await positioning.applyDecision({ companyId, ids: pending.map((item) => item.id), mapKey: map.mapKey, point, state, rejectionReason: decision === "reject" ? reasonCode : null, reviewedAt }, feedback);
    return { companyId, state, point };
  }
}
