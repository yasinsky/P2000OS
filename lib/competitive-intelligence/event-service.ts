import type { AiReasoningRouter } from "../ai-routing/router";
import { normalizeEvidenceText } from "./content";
import {
  CI_EVENT_CANDIDATES_SCHEMA_VERSION,
  CI_EVENT_EXTRACTION_VERSION,
  extractEventCandidates,
  summarizeRejections,
} from "./event-extraction";
import { CI_EVENT_DESCRIPTION_MAX, parseManualEventInput, type CiEvent, type CiEventInsert } from "./events";
import { listEvidenceForEvents, type D1EventRepository } from "./events-repository";
import { markProcessed } from "./evidence-products";
import { recordDecision } from "./feedback";
import { buildCompanyProfileEvidenceSpans } from "./profile-scan";
import { isDecisionListComplete } from "./profile-review-queue";
import type { D1CompetitiveIntelligenceRepository } from "./repository";
import { CI_TREND_SCHEMA_VERSION, synthesizeTrends } from "./trend-synthesis";
import {
  CI_REJECTION_REASONS,
  CiValidationError,
  type CiCompany,
  type CiEventCandidateSet,
  type CiOperation,
  type CiReviewDecisionEntry,
} from "./types";

/**
 * Event and trend workflows (PRD B): manual entry, extraction runs as durable
 * ci_operations, the shared review decision list, corrections as supersessions, and
 * trend synthesis. Storage goes through D1EventRepository; operations, feedback and
 * evidence-product links go through the main repository.
 */

export interface SourceCollector {
  /** Collects one public URL through the bounded collector; returns the evidence it produced. */
  collect(companyId: string, url: string): Promise<{ evidenceId: string | null; errorCode?: string | null }>;
}

const REJECTION_CODES = new Set<string>(CI_REJECTION_REASONS.map(([slug]) => slug));

function host(url: string | null | undefined) {
  if (!url) return null;
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
}

export class CiEventService {
  private readonly now: () => Date;
  private readonly id: () => string;

  constructor(private readonly deps: {
    repository: D1CompetitiveIntelligenceRepository;
    events: D1EventRepository;
    collector?: SourceCollector;
    router?: AiReasoningRouter;
    now?: () => Date;
    id?: () => string;
  }) {
    this.now = deps.now ?? (() => new Date());
    this.id = deps.id ?? (() => crypto.randomUUID());
  }

  private async activeCompany(companyId: string): Promise<CiCompany> {
    const company = await this.deps.repository.getCompany(companyId);
    if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    if (company.status === "archived") {
      throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
    }
    return company;
  }

  private async operation(input: { operationType: string; companyId: string; stage: string; message: string; resultRoute: string }) {
    const createdAt = this.now().toISOString();
    return this.deps.repository.createOperation({
      id: this.id(),
      operationType: input.operationType,
      parentOperationId: null,
      correlationKey: null,
      retryOfId: null,
      companyId: input.companyId,
      sourceId: null,
      evidenceId: null,
      scanId: null,
      analysisId: null,
      proposalId: null,
      briefId: null,
      state: "running",
      stage: input.stage,
      completedUnits: 0,
      totalUnits: 3,
      message: input.message,
      safeErrorCode: null,
      retryable: false,
      attemptCount: 0,
      initiator: "user",
      createdAt,
      startedAt: createdAt,
      heartbeatAt: createdAt,
      completedAt: null,
      resultRoute: input.resultRoute,
      resolvedByOperationId: null,
    } satisfies Omit<CiOperation, "companyName">);
  }

  private async finish(operationId: string, update: Partial<CiOperation> & { state: CiOperation["state"]; message: string }) {
    const at = this.now().toISOString();
    await this.deps.repository.updateOperation(operationId, {
      completedUnits: 3,
      stage: update.stage ?? update.state,
      completedAt: update.state === "awaiting_review" ? null : at,
      heartbeatAt: at,
      ...update,
    });
  }

  // --- Manual entry ---------------------------------------------------------

  /**
   * A person's event. The optional source URL is collected through the normal bounded
   * collector; when that produces evidence, it becomes the citation (the person's quote
   * when it is found in the evidence, otherwise the page's first line verbatim). When
   * collection fails the event is still saved with the person's note, and the result
   * says so.
   */
  async createManualEvent(companyId: string, body: Record<string, unknown>) {
    const company = await this.activeCompany(companyId);
    const input = parseManualEventInput(body);
    let citation: CiEventInsert["citations"][number] | null = null;
    let warning: string | null = null;
    if (input.sourceUrl) {
      if (!this.deps.collector) throw new Error("No source collector is configured.");
      let collected: { evidenceId: string | null; errorCode?: string | null } = { evidenceId: null };
      try {
        collected = await this.deps.collector.collect(company.id, input.sourceUrl);
      } catch (error) {
        collected = { evidenceId: null, errorCode: error instanceof CiValidationError ? error.code : "SOURCE_COLLECTION_FAILED" };
      }
      const evidence = collected.evidenceId ? await this.deps.repository.getEvidence(collected.evidenceId) : null;
      if (evidence) {
        const content = normalizeEvidenceText(evidence.normalizedContent);
        const quote = input.quote ? normalizeEvidenceText(input.quote) : null;
        if (quote && content.toLowerCase().includes(quote.toLowerCase())) {
          const start = content.toLowerCase().indexOf(quote.toLowerCase());
          citation = { evidenceId: evidence.id, excerpt: content.slice(start, start + quote.length), evidenceSpanId: null };
        } else {
          const first = buildCompanyProfileEvidenceSpans([{ id: evidence.id, canonicalUrl: evidence.canonicalUrl ?? "", title: evidence.title, normalizedContent: evidence.normalizedContent }])[0];
          if (first) citation = { evidenceId: evidence.id, excerpt: first.text, evidenceSpanId: first.evidenceSpanId };
          if (quote) warning = "Your quote was not found in the collected page, so the page's first line is cited instead.";
        }
      } else {
        warning = `The source could not be collected (${collected.errorCode ?? "no evidence produced"}). The event is saved with your note and the URL.`;
      }
    }
    const createdAt = this.now().toISOString();
    const event: CiEventInsert = {
      id: this.id(),
      companyId: company.id,
      eventDate: input.eventDate,
      datePrecision: input.datePrecision,
      eventType: input.eventType,
      appearanceRole: input.appearanceRole,
      description: input.description,
      context: input.context,
      state: "accepted",
      origin: "manual",
      manualNote: input.manualNote,
      sourceUrl: input.sourceUrl,
      confidence: null,
      rationale: null,
      supersedesId: null,
      operationId: null,
      taskId: null,
      schemaVersion: null,
      rejectionReason: null,
      createdAt,
      reviewedAt: createdAt,
      citations: citation ? [citation] : [],
    };
    await this.deps.events.insertEvents([event]);
    if (citation) await markProcessed(this.deps.repository, [citation.evidenceId], { type: "event", id: event.id }, this.now());
    return { event: await this.deps.events.getEvent(event.id), warning };
  }

  /** A correction: a new accepted row that supersedes the old one, which stays in history. */
  async correctEvent(eventId: string, body: Record<string, unknown>) {
    const previous = await this.deps.events.getEvent(eventId);
    if (!previous) throw new CiValidationError("Event not found.", "EVENT_NOT_FOUND", 404);
    if (previous.supersededById) throw new CiValidationError("This event was already corrected. Correct the latest version.", "EVENT_SUPERSEDED", 409);
    if (previous.state === "rejected") throw new CiValidationError("A rejected event cannot be corrected.", "EVENT_REJECTED", 409);
    await this.activeCompany(previous.companyId);
    const input = parseManualEventInput({
      eventDate: previous.datePrecision === "month" ? previous.eventDate.slice(0, 7) : previous.eventDate,
      datePrecision: previous.datePrecision,
      eventType: previous.eventType,
      appearanceRole: previous.appearanceRole,
      description: previous.description,
      context: previous.context,
      ...Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined)),
    });
    const createdAt = this.now().toISOString();
    const replacement: CiEventInsert = {
      id: this.id(),
      companyId: previous.companyId,
      eventDate: input.eventDate,
      datePrecision: input.datePrecision,
      eventType: input.eventType,
      appearanceRole: input.appearanceRole,
      description: input.description,
      context: input.context,
      state: "accepted",
      origin: previous.origin,
      manualNote: input.manualNote,
      sourceUrl: previous.sourceUrl,
      confidence: previous.confidence,
      rationale: previous.rationale,
      supersedesId: previous.id,
      operationId: previous.operationId,
      taskId: previous.taskId,
      schemaVersion: previous.schemaVersion,
      rejectionReason: null,
      createdAt,
      reviewedAt: createdAt,
      citations: previous.citations.map(({ evidenceId, excerpt, evidenceSpanId }) => ({ evidenceId, excerpt, evidenceSpanId })),
    };
    const event = await this.deps.events.supersedeEvent(previous.id, replacement);
    await recordDecision(this.deps.repository, {
      entityType: "event", entityId: previous.id, decision: "correct", reason: input.manualNote,
      taskId: previous.taskId, policyVersions: { eventExtractionSchema: CI_EVENT_CANDIDATES_SCHEMA_VERSION },
      pattern: { eventType: previous.eventType, origin: previous.origin, host: host(previous.citations[0]?.sourceUrl) },
    }, { id: this.id, now: this.now });
    return { event };
  }

  // --- Extraction -------------------------------------------------------------

  /** "Find events in evidence": one durable event_extraction operation over the company's evidence. */
  async extractEvents(companyId: string) {
    const company = await this.activeCompany(companyId);
    const route = `/competitive-intelligence/companies/${company.id}`;
    const operation = await this.operation({
      operationType: "event_extraction",
      companyId: company.id,
      stage: "event_extraction",
      message: "Looking for dated events in the collected evidence.",
      resultRoute: route,
    });
    try {
      const evidence = await listEvidenceForEvents(this.deps.events.db, company.id);
      if (!evidence.length) {
        await this.finish(operation.id, { state: "succeeded", stage: "no_evidence", message: "No collected evidence to read yet. Scan the company or add sources first." });
        return { operationId: operation.id, status: "none" as const, proposed: 0, rejected: 0, rejections: [] };
      }
      const existing = await this.deps.events.listEvents({ companyIds: [company.id], states: ["proposed", "accepted"], includeArchived: true });
      const result = await extractEventCandidates({
        company, evidence, existing, operationId: operation.id, router: this.deps.router, now: this.now, id: this.id,
      });
      if (result.status === "unresolved") {
        await this.finish(operation.id, {
          state: "unresolved", stage: "event_extraction", message: `${result.reason} Manual and earlier accepted events still show on the timeline.`,
          safeErrorCode: result.safeErrorCode, retryable: true, attemptCount: result.attemptCount,
        });
        return { operationId: operation.id, status: "unresolved" as const, reason: result.reason, unresolvedReason: `${result.reason} Manual and earlier accepted events still show on the timeline.`, proposed: 0, rejected: 0, rejections: [] };
      }
      await this.deps.events.insertEvents(result.events);
      const rejectedNote = result.rejections.length ? ` ${result.rejections.length} rejected by validation (${summarizeRejections(result.rejections)}).` : "";
      if (result.events.length) {
        await this.finish(operation.id, {
          state: "awaiting_review", stage: "review", attemptCount: result.attemptCount,
          message: `${result.events.length} event candidate${result.events.length === 1 ? "" : "s"} await review.${rejectedNote}`,
          resultRoute: `${route}?event=${operation.id}#profile-review`,
        });
      } else {
        await this.finish(operation.id, { state: "succeeded", stage: "no_events", attemptCount: result.attemptCount, message: `No dated events found in ${evidence.length} evidence item${evidence.length === 1 ? "" : "s"}.${rejectedNote}` });
      }
      return { operationId: operation.id, status: result.status, proposed: result.events.length, rejected: result.rejections.length, rejections: result.rejections };
    } catch (error) {
      await this.finish(operation.id, { state: "failed", stage: "failed", message: "Event extraction stopped before it finished. Nothing was saved.", safeErrorCode: "EVENT_EXTRACTION_FAILED", retryable: true });
      throw error;
    }
  }

  /** Extraction runs with proposed events, shaped as review-queue candidate sets. */
  async listEventCandidateSets(companyId: string): Promise<CiEventCandidateSet[]> {
    const operationIds = await this.deps.events.listProposedEventOperations(companyId);
    const sets: CiEventCandidateSet[] = [];
    for (const operationId of operationIds) {
      const events = await this.deps.events.listEvents({ companyIds: [companyId], operationId, states: ["proposed"], includeArchived: true });
      if (!events.length) continue;
      sets.push({
        id: operationId,
        companyId,
        operationId,
        status: "pending_review",
        createdAt: events[0].createdAt,
        items: events.map((event) => ({
          id: event.id,
          companyId,
          status: "proposed" as const,
          confidence: event.confidence ?? 0,
          rationale: event.rationale ?? "",
          evidenceReferences: event.citations.map((citation) => ({
            evidenceId: citation.evidenceId, excerpt: citation.excerpt, claim: event.description, sourceUrl: citation.sourceUrl ?? "",
          })),
          createdAt: event.createdAt,
          eventDate: event.eventDate,
          datePrecision: event.datePrecision,
          eventType: event.eventType,
          description: event.description,
          context: event.context,
        })).sort((a, b) => b.confidence - a.confidence),
      });
    }
    return sets.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * Applies the shared decision list to one candidate set. Accept sets the event
   * accepted; Edit accepts it and writes the edited description as a superseding row;
   * Reject keeps the row as rejected with its reason. Every decision is a structured
   * feedback event, and evidence behind accepted events is marked processed.
   */
  async reviewEventCandidates(companyId: string, setId: string, body: Record<string, unknown>) {
    await this.activeCompany(companyId);
    const pending = await this.deps.events.listEvents({ companyIds: [companyId], operationId: setId, states: ["proposed"], includeArchived: true });
    if (!pending.length) throw new CiValidationError("This candidate set has nothing left to review.", "EVENT_SET_NOT_PENDING", 409);
    const decisions = Array.isArray(body.decisions) ? body.decisions as CiReviewDecisionEntry[] : [];
    const byId = new Map(decisions.filter((entry) => entry && typeof entry.itemId === "string").map((entry) => [entry.itemId, entry]));
    for (const id of byId.keys()) {
      if (!pending.some((event) => event.id === id)) throw new CiValidationError("A decision refers to an event outside this set.", "EVENT_DECISION_UNKNOWN_ITEM");
    }
    const ids = pending.map((event) => event.id);
    const decisionMap = Object.fromEntries(ids.map((id) => [id, byId.get(id)?.decision]));
    const reasonMap = Object.fromEntries(ids.map((id) => [id, byId.get(id)?.reasonCode]));
    if (!isDecisionListComplete(ids, decisionMap, reasonMap)) {
      throw new CiValidationError("Review every event in this set; a rejection needs a reason.", "EVENT_DECISIONS_INCOMPLETE");
    }
    const reviewedAt = this.now().toISOString();
    const outcome = { accepted: [] as string[], edited: [] as string[], rejected: [] as string[] };
    for (const event of pending) {
      const entry = byId.get(event.id)!;
      const pattern = { eventType: event.eventType, host: host(event.citations[0]?.sourceUrl), dateSource: event.rationale?.includes("published date") ? "metadata" : "excerpt" };
      const policyVersions = { eventExtractionSchema: CI_EVENT_CANDIDATES_SCHEMA_VERSION, eventExtraction: CI_EVENT_EXTRACTION_VERSION };
      if (entry.decision === "reject") {
        if (!REJECTION_CODES.has(entry.reasonCode ?? "")) throw new CiValidationError("Choose a rejection reason from the list.", "EVENT_REJECTION_REASON_INVALID");
        if (!await this.deps.events.reviewEvent(event.id, { state: "rejected", rejectionReason: entry.reasonCode, reviewedAt })) continue;
        await recordDecision(this.deps.repository, { entityType: "event", entityId: event.id, decision: "reject", reason: entry.reasonCode, taskId: event.taskId, policyVersions, pattern }, { id: this.id, now: this.now });
        outcome.rejected.push(event.id);
        continue;
      }
      let finalId = event.id;
      const edited = entry.decision === "edit" ? (entry.editedValue ?? "").trim().replace(/\s+/g, " ") : "";
      if (entry.decision === "edit" && (!edited || edited.length > CI_EVENT_DESCRIPTION_MAX)) {
        throw new CiValidationError(`An edited description must be 1 to ${CI_EVENT_DESCRIPTION_MAX} characters.`, "EVENT_EDIT_INVALID");
      }
      if (!await this.deps.events.reviewEvent(event.id, { state: "accepted", reviewedAt })) continue;
      if (entry.decision === "edit" && edited !== event.description) {
        finalId = this.id();
        await this.deps.events.supersedeEvent(event.id, {
          ...this.toInsert(event),
          id: finalId,
          description: edited,
          state: "accepted",
          supersedesId: event.id,
          createdAt: reviewedAt,
          reviewedAt,
        });
        outcome.edited.push(finalId);
      } else {
        outcome.accepted.push(event.id);
      }
      await recordDecision(this.deps.repository, {
        entityType: "event", entityId: event.id, decision: entry.decision === "edit" ? "edit" : "accept", taskId: event.taskId, policyVersions, pattern,
        reason: entry.decision === "edit" ? `Edited from: ${event.description}` : null,
      }, { id: this.id, now: this.now });
      await markProcessed(this.deps.repository, event.citations.map((citation) => citation.evidenceId), { type: "event", id: finalId }, this.now());
    }
    const operation = await this.deps.repository.getOperation(setId);
    if (operation && operation.state === "awaiting_review") {
      await this.finish(setId, {
        state: "succeeded", stage: "review_completed",
        message: `Review applied: ${outcome.accepted.length + outcome.edited.length} accepted, ${outcome.rejected.length} rejected.`,
        resultRoute: `/context?tab=timeline`,
      });
    }
    return outcome;
  }

  private toInsert(event: CiEvent): CiEventInsert {
    return {
      id: event.id, companyId: event.companyId, eventDate: event.eventDate, datePrecision: event.datePrecision,
      eventType: event.eventType, appearanceRole: event.appearanceRole, description: event.description, context: event.context,
      state: event.state, origin: event.origin, manualNote: event.manualNote, sourceUrl: event.sourceUrl,
      confidence: event.confidence, rationale: event.rationale, supersedesId: event.supersedesId,
      operationId: event.operationId, taskId: event.taskId, schemaVersion: event.schemaVersion,
      rejectionReason: event.rejectionReason, createdAt: event.createdAt, reviewedAt: event.reviewedAt,
      citations: event.citations.map(({ evidenceId, excerpt, evidenceSpanId }) => ({ evidenceId, excerpt, evidenceSpanId })),
    };
  }

  // --- Trends -----------------------------------------------------------------

  async synthesizeTrends(companyId: string) {
    const company = await this.activeCompany(companyId);
    const acceptedEvents = await this.deps.events.listEvents({ companyIds: [company.id], states: ["accepted"] });
    const operation = await this.operation({
      operationType: "trend_synthesis",
      companyId: company.id,
      stage: "trend_synthesis",
      message: "Summarising trends from accepted events.",
      resultRoute: `/context?tab=timeline`,
    });
    const result = await synthesizeTrends({ company, acceptedEvents, operationId: operation.id, router: this.deps.router, now: this.now, id: this.id });
    if (result.status === "insufficient") {
      await this.finish(operation.id, { state: "blocked", stage: "readiness", message: result.missing.join(" "), safeErrorCode: "TREND_READINESS_INSUFFICIENT" });
      return { operationId: operation.id, status: result.status, missing: result.missing, proposed: 0 };
    }
    if (result.status === "unresolved") {
      await this.finish(operation.id, { state: "unresolved", stage: "trend_synthesis", message: result.reason, safeErrorCode: result.safeErrorCode, retryable: true });
      return { operationId: operation.id, status: result.status, reason: result.reason, unresolvedReason: result.reason, proposed: 0 };
    }
    await this.deps.events.insertTrends(result.trends);
    const dropped = result.rejections.length ? ` ${result.rejections.length} dropped for missing or unknown citations.` : "";
    await this.finish(operation.id, {
      state: "succeeded", stage: result.trends.length ? "proposed" : "no_trends",
      message: result.trends.length ? `${result.trends.length} trend${result.trends.length === 1 ? "" : "s"} proposed for review.${dropped}` : `No clear trajectory in the accepted events.${dropped}`,
    });
    return { operationId: operation.id, status: result.status, proposed: result.trends.length, rejections: result.rejections };
  }

  async reviewTrend(trendId: string, body: Record<string, unknown>) {
    const decision = body.decision === "accept" ? "accept" : body.decision === "reject" ? "reject" : null;
    if (!decision) throw new CiValidationError("Decision must be accept or reject.", "TREND_DECISION_INVALID");
    const reasonCode = typeof body.reasonCode === "string" ? body.reasonCode : null;
    if (decision === "reject" && !REJECTION_CODES.has(reasonCode ?? "")) throw new CiValidationError("Choose a rejection reason from the list.", "TREND_REJECTION_REASON_INVALID");
    const changed = await this.deps.events.reviewTrend(trendId, { state: decision === "accept" ? "accepted" : "rejected", rejectionReason: decision === "reject" ? reasonCode : null, reviewedAt: this.now().toISOString() });
    if (!changed) throw new CiValidationError("This trend was already reviewed or does not exist.", "TREND_NOT_PENDING", 409);
    await recordDecision(this.deps.repository, {
      entityType: "trend", entityId: trendId, decision, reason: reasonCode,
      policyVersions: { trendSchema: CI_TREND_SCHEMA_VERSION },
    }, { id: this.id, now: this.now });
    return { trendId, state: decision === "accept" ? "accepted" : "rejected" };
  }
}
