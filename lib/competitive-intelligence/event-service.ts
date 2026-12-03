import type { AiReasoningRouter } from "../ai-routing/router";
import type { Statement } from "../statements";
import type { ChatEventResult } from "../chat-event-session";
import { normalizeEvidenceText } from "./content";
import {
  CI_EVENT_CANDIDATES_SCHEMA_VERSION,
  CI_EVENT_EXTRACTION_VERSION,
  extractEventCandidates,
  summarizeRejections,
  dateMentionedIn,
} from "./event-extraction";
import { relationFor, suggestLinks, type CiEventLink, type CiEventLinkSuggestion } from "./event-links";
import { CI_EVENT_DATE_LABEL_MAX, CI_EVENT_DESCRIPTION_MAX, CI_EVENT_MAX_DATES, isEventType, normalizeEventDate, parseManualEventInput, type CiEvent, type CiEventDate, type CiEventInsert } from "./events";
import { listEvidenceForEvents, type D1EventRepository } from "./events-repository";
import { markProcessed } from "./evidence-products";
import { recordDecision } from "./feedback";
import { D1ExtractionLedger, deltaEnabled, unitIdFor } from "./extraction-delta";
import { D1PageStructureRepository } from "./page-structure-repository";
import { buildCompanyProfileEvidenceSpans, buildCompanyProfileScanInput } from "./profile-scan";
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

const EVENT_DELTA_TASK = "event_extraction";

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

  private async operation(input: { id?: string; correlationKey?: string; operationType: string; companyId: string; stage: string; message: string; resultRoute: string }) {
    const createdAt = this.now().toISOString();
    return this.deps.repository.createOperation({
      id: input.id ?? this.id(),
      operationType: input.operationType,
      parentOperationId: null,
      correlationKey: input.correlationKey ?? null,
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
      dates: previous.dates,
    };
    const event = await this.deps.events.supersedeEvent(previous.id, replacement);
    await recordDecision(this.deps.repository, {
      entityType: "event", entityId: previous.id, decision: "correct", reason: input.manualNote,
      taskId: previous.taskId, policyVersions: { eventExtractionSchema: CI_EVENT_CANDIDATES_SCHEMA_VERSION },
      pattern: { eventType: previous.eventType, origin: previous.origin, host: host(previous.citations[0]?.sourceUrl) },
    }, { id: this.id, now: this.now });
    return { event };
  }

  /**
   * Merges a duplicate into the event that stays: the kept event gets a new version carrying every date of both
   * (each headline date keeps a label), and the duplicate is retired by a new rejected version that points at it.
   * Nothing is deleted: both earlier versions stay in the history, and links of the duplicate move to the kept event.
   */
  async mergeEvents(keepId: string, body: Record<string, unknown>) {
    const dropId = typeof body.mergeId === "string" ? body.mergeId : "";
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 1_000) : "";
    if (!dropId) throw new CiValidationError("Choose the duplicate to merge in.", "EVENT_MERGE_TARGET_REQUIRED");
    if (!note) throw new CiValidationError("Say why these are the same event.", "EVENT_FIELD_REQUIRED");
    const [keep, drop] = await Promise.all([this.deps.events.currentVersion(keepId), this.deps.events.currentVersion(dropId)]);
    if (!keep || !drop) throw new CiValidationError("Event not found.", "EVENT_NOT_FOUND", 404);
    if (keep.id === drop.id) throw new CiValidationError("An event cannot be merged into itself.", "EVENT_MERGE_SELF", 400);
    if (keep.companyId !== drop.companyId) throw new CiValidationError("Only events of the same organisation can be merged.", "EVENT_MERGE_COMPANY", 409);
    if (keep.state !== "accepted" || drop.state !== "accepted") throw new CiValidationError("Only accepted events can be merged.", "EVENT_MERGE_NOT_ACCEPTED", 409);
    await this.activeCompany(keep.companyId);
    const label = (value: unknown, fallback: string) => (typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ").slice(0, CI_EVENT_DATE_LABEL_MAX) : fallback);
    const withHeadline = (event: CiEvent, headlineLabel: string) => (event.dates.some((entry) => entry.date === event.eventDate && entry.datePrecision === event.datePrecision)
      ? event.dates
      : [...event.dates, { label: headlineLabel, date: event.eventDate, datePrecision: event.datePrecision }]);
    const dates: CiEventDate[] = [];
    for (const entry of [...withHeadline(keep, label(body.keepLabel, "Date")), ...withHeadline(drop, label(body.mergeLabel, "Date"))]) {
      if (!dates.some((known) => known.date === entry.date && known.datePrecision === entry.datePrecision)) dates.push(entry);
    }
    dates.sort((a, b) => a.date.localeCompare(b.date)).splice(CI_EVENT_MAX_DATES);
    const description = typeof body.description === "string" && body.description.trim() ? body.description.trim().replace(/\s+/g, " ") : keep.description;
    if (description.length > CI_EVENT_DESCRIPTION_MAX) throw new CiValidationError(`Description must be at most ${CI_EVENT_DESCRIPTION_MAX} characters.`, "EVENT_FIELD_TOO_LONG");
    const createdAt = this.now().toISOString();
    const keptId = this.id();
    const kept: CiEventInsert = { ...this.toInsert(keep), id: keptId, description, state: "accepted", supersedesId: keep.id, manualNote: note, createdAt, reviewedAt: createdAt, dates };
    const retired: CiEventInsert = { ...this.toInsert(drop), id: this.id(), state: "rejected", supersedesId: drop.id, manualNote: note, rejectionReason: `merged_into:${keptId}`, createdAt, reviewedAt: createdAt, dates: drop.dates };
    const movedLinks = await this.deps.events.listLinks(drop.id);
    await this.deps.events.supersedeEvent(keep.id, kept);
    await this.deps.events.supersedeEvent(drop.id, retired);
    for (const link of movedLinks) {
      if (link.event.id !== keep.id) await this.deps.events.addLink({ id: this.id(), eventId: keptId, linkedEventId: link.event.id, relation: link.relation, note: link.note, verifiedAt: link.verifiedAt });
    }
    for (const [event, decision] of [[keep, "correct"], [drop, "reject"]] as const) {
      await recordDecision(this.deps.repository, {
        entityType: "event", entityId: event.id, decision, reason: `Merged duplicate events: ${note}`,
        taskId: event.taskId, policyVersions: { eventExtractionSchema: CI_EVENT_CANDIDATES_SCHEMA_VERSION },
        pattern: { eventType: event.eventType, origin: event.origin, host: host(event.citations[0]?.sourceUrl) },
      }, { id: this.id, now: this.now });
    }
    return { event: await this.deps.events.getEvent(keptId), retiredEventId: retired.id };
  }

  // --- Links between events -----------------------------------------------------

  /** Verified links of an event plus reviewed events a person could verify as connected. Suggestions are never stored. */
  async eventLinks(eventId: string): Promise<{ links: CiEventLink[]; suggestions: CiEventLinkSuggestion[] }> {
    const event = await this.deps.events.currentVersion(eventId);
    if (!event) throw new CiValidationError("Event not found.", "EVENT_NOT_FOUND", 404);
    const links = await this.deps.events.listLinks(event.id);
    if (event.state !== "accepted") return { links, suggestions: [] };
    const [candidates, own] = await Promise.all([
      this.deps.events.listEvents({ states: ["accepted"] }),
      this.deps.events.versionIds(event.id),
    ]);
    return { links, suggestions: suggestLinks(event, candidates, new Set(links.map((link) => link.event.id)), new Set(own)) };
  }

  /** A reviewer confirms that two reviewed events are connected. The relation follows from who published each. */
  async verifyEventLink(eventId: string, body: Record<string, unknown>) {
    const linkedId = typeof body.linkedEventId === "string" ? body.linkedEventId : "";
    if (!linkedId) throw new CiValidationError("Choose the event to link.", "EVENT_LINK_TARGET_REQUIRED");
    const [event, other] = await Promise.all([this.deps.events.currentVersion(eventId), this.deps.events.currentVersion(linkedId)]);
    if (!event || !other) throw new CiValidationError("Event not found.", "EVENT_NOT_FOUND", 404);
    if (event.id === other.id) throw new CiValidationError("An event cannot be linked to itself.", "EVENT_LINK_SELF", 400);
    if (event.state !== "accepted" || other.state !== "accepted") {
      throw new CiValidationError("Only reviewed (accepted) events can be linked. Review both events first.", "EVENT_LINK_NOT_REVIEWED", 409);
    }
    await this.activeCompany(event.companyId);
    const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : null;
    const created = await this.deps.events.addLink({ id: this.id(), eventId: event.id, linkedEventId: other.id, relation: relationFor(event, other), note, verifiedAt: this.now().toISOString() });
    if (!created) throw new CiValidationError("These events are already linked.", "EVENT_LINK_EXISTS", 409);
    return this.eventLinks(event.id);
  }

  async removeEventLink(eventId: string, linkId: string) {
    const event = await this.deps.events.currentVersion(eventId);
    if (!event) throw new CiValidationError("Event not found.", "EVENT_NOT_FOUND", 404);
    await this.activeCompany(event.companyId);
    if (!await this.deps.events.removeLink(event.id, linkId)) throw new CiValidationError("That link was not found.", "EVENT_LINK_NOT_FOUND", 404);
    return this.eventLinks(event.id);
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
      // Delta: lines already read at this extraction version, and page chrome, are not sent again.
      // Any failure here falls back to reading everything, as before.
      const ledger = new D1ExtractionLedger(this.deps.events.db);
      let delta: { processed: Set<string>; chrome: Set<string> } | undefined;
      if (deltaEnabled()) {
        try {
          const units = buildCompanyProfileEvidenceSpans(buildCompanyProfileScanInput(evidence)).map((span) => unitIdFor(span.text));
          delta = {
            processed: await ledger.processed(company.id, EVENT_DELTA_TASK, CI_EVENT_EXTRACTION_VERSION, units),
            chrome: await new D1PageStructureRepository(this.deps.events.db).chromeBlockIds(company.id),
          };
        } catch {
          delta = undefined;
        }
      }
      const result = await extractEventCandidates({
        company, evidence, existing, operationId: operation.id, router: this.deps.router, now: this.now, id: this.id, delta,
      });
      if (result.status !== "unresolved" && result.delta?.readUnits.length && result.attemptCount > 0) {
        try { await ledger.mark(company.id, EVENT_DELTA_TASK, CI_EVENT_EXTRACTION_VERSION, result.delta.readUnits, this.now().toISOString()); } catch { /* the lines are simply read again next time */ }
      }
      const skipped = result.delta ? result.delta.skippedProcessed + result.delta.skippedChrome + result.delta.skippedShort : 0;
      const skippedNote = skipped ? ` Skipped ${skipped} line${skipped === 1 ? "" : "s"} already read or repeated on every page.` : "";
      if (result.status === "none" && result.attemptCount === 0 && result.delta) {
        await this.finish(operation.id, { state: "succeeded", stage: "no_new_content", message: `Nothing new to read since the last run.${skippedNote}` });
        return { operationId: operation.id, status: "none" as const, proposed: 0, rejected: 0, rejections: [] };
      }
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
          message: `${result.events.length} event candidate${result.events.length === 1 ? "" : "s"} await review.${rejectedNote}${skippedNote}`,
          resultRoute: `${route}?event=${operation.id}#profile-review`,
        });
      } else {
        await this.finish(operation.id, { state: "succeeded", stage: "no_events", attemptCount: result.attemptCount, message: `No dated events found in ${evidence.length} evidence item${evidence.length === 1 ? "" : "s"}.${rejectedNote}${skippedNote}` });
      }
      return { operationId: operation.id, status: result.status, proposed: result.events.length, rejected: result.rejections.length, rejections: result.rejections };
    } catch (error) {
      await this.finish(operation.id, { state: "failed", stage: "failed", message: "Event extraction stopped before it finished. Nothing was saved.", safeErrorCode: "EVENT_EXTRACTION_FAILED", retryable: true });
      throw error;
    }
  }

  /** Read durable outcomes without invoking AI or changing review decisions. */
  async chatEventResult(companyId: string, requestId: string): Promise<ChatEventResult> {
    const operation = await this.deps.repository.getOperationByCorrelationKey(`chat-events:${requestId}:${companyId}`);
    if (!operation || operation.companyId !== companyId || operation.operationType !== "event_extraction") {
      return { companyId, operationId: "", status: "not_started", candidates: [], rejections: [] };
    }
    const candidates = await this.deps.events.listEvents({ companyIds: [companyId], operationId: operation.id, includeArchived: true });
    const working = operation.state === "running" || operation.state === "queued";
    const stale = working && this.now().getTime() - Date.parse(operation.heartbeatAt ?? operation.createdAt) >= 15 * 60_000;
    const unresolved = stale || ["unresolved", "failed", "stale", "blocked"].includes(operation.state);
    return {
      companyId, operationId: operation.id,
      status: unresolved ? "unresolved" : working ? "running" : candidates.some((event) => event.state === "proposed") ? "proposed" : candidates.length ? "reviewed" : "none",
      candidates, rejections: [],
      reason: stale ? "This extraction stopped reporting progress. Saved candidates remain available; retry only the unfinished work." : operation.message,
    };
  }

  /** A chat run reads only its server-reconstructed excerpts, not whole documents or page metadata dates. */
  async extractChatEvents(companyId: string, statements: Statement[], question: string, requestId?: string): Promise<ChatEventResult> {
    const company = await this.activeCompany(companyId);
    if (!statements.length || statements.some((statement) => statement.companyId !== companyId)) {
      throw new CiValidationError("Choose stored excerpts from this organisation.", "EVENT_CHAT_SELECTION_INVALID", 400);
    }
    const operationId = this.id();
    const operation = await this.operation({
      id: operationId, correlationKey: requestId ? `chat-events:${requestId}:${companyId}` : undefined,
      operationType: "event_extraction", companyId, stage: "chat_event_extraction",
      message: "Finding Timeline candidates in the selected chat excerpts.",
      resultRoute: `/competitive-intelligence/companies/${companyId}#profile-review`,
    });
    // The unique correlation key makes simultaneous/replayed requests share one run.
    if (requestId && operation.id !== operationId) return this.chatEventResult(companyId, requestId);
    try {
      const evidenceIds = [...new Set(statements.map((statement) => statement.evidenceId))];
      const evidence = evidenceIds.map((id) => ({
        id, title: statements.find((statement) => statement.evidenceId === id)!.sourceTitle,
        canonicalUrl: "", normalizedContent: statements.filter((statement) => statement.evidenceId === id).map((statement) => statement.text).join("\n\n"),
        publishedAt: null,
      }));
      const existing = await this.deps.events.listEvents({ companyIds: [companyId], states: ["proposed", "accepted"], includeArchived: true });
      const result = await extractEventCandidates({
        company, evidence, existing, operationId: operation.id, router: this.deps.router,
        now: this.now, id: this.id, dataSensitivity: "confidential", chatQuestion: question,
        evidenceSpans: statements.map((statement) => ({
          evidenceId: statement.evidenceId, evidenceSpanId: `${statement.id}:chat`, text: statement.text,
        })),
      });
      if (result.status === "unresolved") {
        await this.finish(operation.id, { state: "unresolved", message: result.reason, safeErrorCode: result.safeErrorCode, retryable: true });
        return { companyId, operationId: operation.id, status: "unresolved" as const, reason: result.reason, candidates: [], rejections: result.rejections };
      }
      await this.deps.events.insertEvents(result.events.map((event) => ({
        ...event, manualNote: `Proposed from chat reading: ${question}`.slice(0, 1000),
      })), { deduplicate: true });
      const candidates = await this.deps.events.listEvents({ companyIds: [companyId], operationId: operation.id, states: ["proposed"] });
      await this.finish(operation.id, {
        state: candidates.length ? "awaiting_review" : "succeeded", stage: candidates.length ? "review" : "no_events",
        attemptCount: result.attemptCount,
        message: `${candidates.length} chat Timeline candidates await review; ${result.rejections.length} validation rejections.${candidates.length < result.events.length ? " Already-saved matching events were not duplicated." : ""}`,
        resultRoute: `/competitive-intelligence/companies/${companyId}?event=${operation.id}#profile-review`,
      });
      return {
        companyId, operationId: operation.id, status: candidates.length ? "proposed" as const : "none" as const,
        candidates,
        rejections: result.rejections,
      };
    } catch (error) {
      await this.finish(operation.id, { state: "failed", message: "Chat event extraction failed. Check the review queue before retrying.", safeErrorCode: "EVENT_CHAT_EXTRACTION_FAILED", retryable: true });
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
          relation: event.relation,
          relatedEventId: event.relatedEventId,
        })).sort((a, b) => b.confidence - a.confidence),
      });
    }
    return sets.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * Applies the shared decision list to one candidate set. Accept sets the event
   * accepted; Edit atomically accepts it and writes a superseding correction;
   * Reject keeps the row as rejected with its reason. Every decision is a structured
   * feedback event, and evidence behind accepted events is marked processed.
   */
  async reviewEventCandidates(companyId: string, setId: string, body: Record<string, unknown>) {
    await this.activeCompany(companyId);
    const allPending = await this.deps.events.listEvents({ companyIds: [companyId], operationId: setId, states: ["proposed"], includeArchived: true });
    if (body.itemIds !== undefined && (!Array.isArray(body.itemIds) || !body.itemIds.length || body.itemIds.some((id) => typeof id !== "string" || !allPending.some((event) => event.id === id)))) {
      throw new CiValidationError("Select pending events from this candidate set.", "EVENT_REVIEW_SELECTION_INVALID", 409);
    }
    const selected = Array.isArray(body.itemIds) ? new Set(body.itemIds) : null;
    const pending = selected ? allPending.filter((event) => selected.has(event.id)) : allPending;
    if (!pending.length) throw new CiValidationError("This candidate set has nothing left to review.", "EVENT_SET_NOT_PENDING", 409);
    const decisions = Array.isArray(body.decisions) ? body.decisions as CiReviewDecisionEntry[] : [];
    if (decisions.some((entry) => !entry || typeof entry !== "object" || typeof entry.itemId !== "string" || (entry.editedValue !== undefined && typeof entry.editedValue !== "string"))) {
      throw new CiValidationError("Each event decision needs a valid item ID and text edit.", "EVENT_DECISION_INVALID");
    }
    const byId = new Map(decisions.filter((entry) => entry && typeof entry.itemId === "string").map((entry) => [entry.itemId, entry]));
    if (byId.size !== decisions.length) throw new CiValidationError("Submit each event decision once.", "EVENT_DECISION_INVALID");
    for (const id of byId.keys()) {
      if (!pending.some((event) => event.id === id)) throw new CiValidationError("A decision refers to an event outside this set.", "EVENT_DECISION_UNKNOWN_ITEM");
    }
    const ids = pending.map((event) => event.id);
    const decisionMap = Object.fromEntries(ids.map((id) => [id, byId.get(id)?.decision]));
    const reasonMap = Object.fromEntries(ids.map((id) => [id, byId.get(id)?.reasonCode]));
    if (!isDecisionListComplete(ids, decisionMap, reasonMap)) {
      throw new CiValidationError("Review every event in this set; a rejection needs a reason.", "EVENT_DECISIONS_INCOMPLETE");
    }
    // Validate the whole request before applying any decisions.
    for (const entry of byId.values()) {
      if (entry.decision === "reject" && !REJECTION_CODES.has(entry.reasonCode ?? "")) throw new CiValidationError("Choose a rejection reason from the list.", "EVENT_REJECTION_REASON_INVALID");
      if (entry.decision === "edit" && (!(entry.editedValue ?? "").trim() || (entry.editedValue ?? "").trim().replace(/\s+/g, " ").length > CI_EVENT_DESCRIPTION_MAX)) {
        throw new CiValidationError(`An edited description must be 1 to ${CI_EVENT_DESCRIPTION_MAX} characters.`, "EVENT_EDIT_INVALID");
      }
      if (entry.editedEvent !== undefined) {
        const edit = entry.editedEvent;
        if (entry.decision !== "edit" || !edit || (edit.datePrecision !== "day" && edit.datePrecision !== "month") || !normalizeEventDate(edit.eventDate, edit.datePrecision) || !isEventType(edit.eventType)) {
          throw new CiValidationError("Choose a valid event date, precision and type.", "EVENT_EDIT_INVALID");
        }
        const event = pending.find((item) => item.id === entry.itemId)!;
        const date = normalizeEventDate(edit.eventDate, edit.datePrecision)!;
        if ((date !== event.eventDate || edit.datePrecision !== event.datePrecision) && !event.citations.some((citation) => dateMentionedIn(citation.excerpt, date, edit.datePrecision))) {
          throw new CiValidationError("The edited date and precision must be stated in a supporting excerpt. Resolve the source date before accepting.", "EVENT_EDIT_DATE_UNSUPPORTED");
        }
      }
    }
    const reviewedAt = this.now().toISOString();
    const outcome = { accepted: [] as string[], edited: [] as string[], rejected: [] as string[] };
    for (const event of pending) {
      const entry = byId.get(event.id)!;
      const pattern = { eventType: event.eventType, host: host(event.citations[0]?.sourceUrl), dateSource: event.rationale?.includes("published date") ? "metadata" : "excerpt" };
      const policyVersions = { eventExtractionSchema: CI_EVENT_CANDIDATES_SCHEMA_VERSION, eventExtraction: CI_EVENT_EXTRACTION_VERSION };
      if (entry.decision === "reject") {
        if (!REJECTION_CODES.has(entry.reasonCode ?? "")) throw new CiValidationError("Choose a rejection reason from the list.", "EVENT_REJECTION_REASON_INVALID");
        if (!await this.deps.events.reviewEvent(event.id, { state: "rejected", rejectionReason: entry.reasonCode, reviewedAt })) throw new CiValidationError("This event was reviewed elsewhere. Refresh the queue to check its state.", "EVENT_REVIEW_CONFLICT", 409);
        await recordDecision(this.deps.repository, { entityType: "event", entityId: event.id, decision: "reject", reason: entry.reasonCode, taskId: event.taskId, policyVersions, pattern }, { id: this.id, now: this.now });
        outcome.rejected.push(event.id);
        continue;
      }
      let finalId = event.id;
      const edited = entry.decision === "edit" ? (entry.editedValue ?? "").trim().replace(/\s+/g, " ") : "";
      if (entry.decision === "edit" && (!edited || edited.length > CI_EVENT_DESCRIPTION_MAX)) {
        throw new CiValidationError(`An edited description must be 1 to ${CI_EVENT_DESCRIPTION_MAX} characters.`, "EVENT_EDIT_INVALID");
      }
      if (entry.decision === "edit" && (edited !== event.description || entry.editedEvent)) {
        finalId = this.id();
        const saved = await this.deps.events.acceptWithCorrection(event.id, {
          ...this.toInsert(event),
          id: finalId,
          description: edited,
          ...(entry.editedEvent ? { eventDate: normalizeEventDate(entry.editedEvent.eventDate, entry.editedEvent.datePrecision)!, datePrecision: entry.editedEvent.datePrecision, eventType: isEventType(entry.editedEvent.eventType) ? entry.editedEvent.eventType : event.eventType } : {}),
          state: "accepted",
          supersedesId: event.id,
          createdAt: reviewedAt,
          reviewedAt,
        }, reviewedAt);
        if (!saved) throw new CiValidationError("This event was reviewed elsewhere. Refresh the queue to check its state.", "EVENT_REVIEW_CONFLICT", 409);
        outcome.edited.push(finalId);
      } else {
        if (!await this.deps.events.reviewEvent(event.id, { state: "accepted", reviewedAt })) throw new CiValidationError("This event was reviewed elsewhere. Refresh the queue to check its state.", "EVENT_REVIEW_CONFLICT", 409);
        outcome.accepted.push(event.id);
      }
      await recordDecision(this.deps.repository, {
        entityType: "event", entityId: event.id, decision: entry.decision === "edit" ? "edit" : "accept", taskId: event.taskId, policyVersions, pattern,
        reason: entry.decision === "edit" ? `Edited from: ${event.description}` : null,
      }, { id: this.id, now: this.now });
      await markProcessed(this.deps.repository, event.citations.map((citation) => citation.evidenceId), { type: "event", id: finalId }, this.now());
    }
    const operation = await this.deps.repository.getOperation(setId);
    const remaining = await this.deps.events.listEvents({ companyIds: [companyId], operationId: setId, states: ["proposed"], includeArchived: true });
    if (operation && operation.state === "awaiting_review" && !remaining.length) {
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
      dates: event.dates,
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
