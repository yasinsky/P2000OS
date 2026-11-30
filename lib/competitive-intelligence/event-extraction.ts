import type { AiReasoningRouter } from "../ai-routing/router";
import { normalizeEvidenceText } from "./content";
import { classifyClaim, claimKey } from "./claim-key";
import { selectDelta, type DeltaSelection } from "./extraction-delta";
import {
  CI_APPEARANCE_ROLES,
  CI_EVENT_DATE_LABEL_MAX,
  CI_EVENT_DESCRIPTION_MAX,
  CI_EVENT_MAX_DATES,
  CI_EVENT_TYPES,
  isEventType,
  normalizeEventDate,
  type CiAppearanceRole,
  type CiDatePrecision,
  type CiEvent,
  type CiEventDate,
  type CiEventInsert,
  type CiEventType,
} from "./events";
import {
  buildCompanyProfileEvidenceSpans,
  buildCompanyProfileScanInput,
  type ProfileScanEvidenceDocument,
  type ProfileScanEvidenceSpan,
} from "./profile-scan";
import { CI_MODULE_ID } from "./types";

/**
 * Event-candidate extraction (PRD B, plan 5.B step 4). One structured router task per
 * evidence set. The model cites evidenceSpanIds only; the application resolves each id
 * to its preserved verbatim text, so every stored excerpt is exact. Every candidate is
 * then checked deterministically and rejected with a reason when it fails.
 */

export const CI_EVENT_CANDIDATES_SCHEMA_VERSION = "ci_event_candidates_v1";
export const CI_EVENT_EXTRACTION_VERSION = "1.0.0";
export const CI_EVENT_EXTRACTION_LIMITS = { maxCandidates: 12, maxReferences: 3 } as const;

export const ciEventCandidatesOutputSchema = {
  type: "object",
  required: ["events"],
  additionalProperties: false,
  properties: {
    events: {
      type: "array",
      maxItems: CI_EVENT_EXTRACTION_LIMITS.maxCandidates,
      items: {
        type: "object",
        required: ["eventDate", "datePrecision", "dateLabel", "dates", "eventType", "appearanceRole", "description", "context", "confidence", "rationale", "evidence"],
        additionalProperties: false,
        properties: {
          eventDate: { type: "string", minLength: 7, maxLength: 10 },
          datePrecision: { type: "string", enum: ["day", "month"] },
          dateLabel: { type: "string", minLength: 1, maxLength: CI_EVENT_DATE_LABEL_MAX },
          dates: {
            type: "array",
            maxItems: CI_EVENT_MAX_DATES,
            items: {
              type: "object",
              required: ["label", "date", "datePrecision"],
              additionalProperties: false,
              properties: {
                label: { type: "string", minLength: 1, maxLength: CI_EVENT_DATE_LABEL_MAX },
                date: { type: "string", minLength: 7, maxLength: 10 },
                datePrecision: { type: "string", enum: ["day", "month"] },
              },
            },
          },
          eventType: { type: "string", enum: [...CI_EVENT_TYPES] },
          appearanceRole: { type: ["string", "null"], enum: [...CI_APPEARANCE_ROLES, null] },
          description: { type: "string", minLength: 1, maxLength: CI_EVENT_DESCRIPTION_MAX },
          context: { type: ["string", "null"], maxLength: 600 },
          confidence: { type: "number", minimum: 0, maximum: 100 },
          rationale: { type: "string", minLength: 1, maxLength: 400 },
          evidence: {
            type: "array",
            minItems: 1,
            maxItems: CI_EVENT_EXTRACTION_LIMITS.maxReferences,
            items: {
              type: "object",
              required: ["evidenceId", "evidenceSpanId"],
              additionalProperties: false,
              properties: {
                evidenceId: { type: "string", minLength: 1, maxLength: 100 },
                evidenceSpanId: { type: "string", minLength: 1, maxLength: 200 },
              },
            },
          },
        },
      },
    },
  },
} as const;

export interface EventExtractionEvidence extends ProfileScanEvidenceDocument {
  publishedAt: string | null;
}

export type EventRejectionCode =
  | "MALFORMED_CANDIDATE"
  | "UNKNOWN_EVENT_TYPE"
  | "INVALID_DATE"
  | "UNKNOWN_EVIDENCE_SPAN"
  | "SPAN_NOT_IN_EVIDENCE"
  | "DATE_NOT_IN_EVIDENCE"
  | "INVALID_DESCRIPTION"
  | "DUPLICATE_EVENT";

export interface EventRejection {
  index: number;
  code: EventRejectionCode;
  existingEventId?: string;
  message: string;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/**
 * True when the text states this date, at the given precision. Recognises ISO dates,
 * day-month-year and month-day-year with full or abbreviated month names, dotted
 * European dates, and (month precision) "Month YYYY" or YYYY-MM. Deliberately strict:
 * "Q3" or "next spring" do not count.
 */
export function dateMentionedIn(text: string, isoDate: string, precision: CiDatePrecision) {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month) return false;
  const haystack = normalizeEvidenceText(text).toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/[,]/g, " ").replace(/\s+/g, " ");
  const mm = String(month).padStart(2, "0");
  const name = MONTHS[month - 1];
  const short = name.slice(0, 3);
  const monthName = `(?:${name}|${short}\\.?${name === "september" ? "|sept\\.?" : ""})`;
  const patterns: RegExp[] = [];
  if (precision === "day") {
    const dd = String(day).padStart(2, "0");
    const d = `0?${day}`;
    patterns.push(
      new RegExp(`\\b${year}[-/.]${mm}[-/.]${dd}\\b`),
      new RegExp(`\\b${d}\\s+${monthName}\\s+${year}\\b`),
      new RegExp(`\\b${monthName}\\s+${d}\\s+${year}\\b`),
      new RegExp(`\\b${d}\\.\\s?0?${month}\\.\\s?${year}\\b`),
    );
  } else {
    patterns.push(
      new RegExp(`\\b${year}-${mm}\\b`),
      new RegExp(`\\b${monthName}\\s+(?:0?\\d{1,2}\\s+)?${year}\\b`),
      new RegExp(`\\b0?\\d{1,2}\\s+${monthName}\\s+${year}\\b`),
    );
  }
  return patterns.some((pattern) => pattern.test(haystack));
}

/** True when evidence metadata (the published date) carries this date at this precision. */
export function dateInMetadata(publishedAt: string | null, isoDate: string, precision: CiDatePrecision) {
  if (!publishedAt) return false;
  const published = publishedAt.slice(0, 10);
  return precision === "day" ? published === isoDate : published.slice(0, 7) === isoDate.slice(0, 7);
}

export interface EventCandidateDraft {
  /** Every stated date including the headline one, oldest first. */
  dates: CiEventDate[];
  eventDate: string;
  datePrecision: CiDatePrecision;
  eventType: CiEventType;
  appearanceRole: CiAppearanceRole | null;
  description: string;
  context: string | null;
  confidence: number;
  rationale: string;
  dateSource: "excerpt" | "metadata";
  citations: Array<{ evidenceId: string; evidenceSpanId: string; excerpt: string }>;
  claimKey: string;
  /** "update": a similar claim is already stored well apart in time. Linked, not dropped. */
  relation: "new" | "update";
  relatedEventId: string | null;
}

/**
 * The dates an event states, headline date first labelled, then every further date the model listed
 * (an opening date next to a deadline, say). A further date counts only when a cited excerpt itself
 * states it; anything else is dropped without rejecting the event. Result is oldest first.
 */
function collectDates(item: Record<string, unknown>, headline: { eventDate: string; precision: CiDatePrecision; citations: Array<{ excerpt: string }> }): CiEventDate[] {
  const clean = (value: unknown, fallback: string) => {
    const label = typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, CI_EVENT_DATE_LABEL_MAX) : "";
    return label || fallback;
  };
  const dates: CiEventDate[] = [{ label: clean(item.dateLabel, "Event date"), date: headline.eventDate, datePrecision: headline.precision }];
  const extra = Array.isArray(item.dates) ? item.dates : [];
  for (const raw of extra) {
    if (dates.length >= CI_EVENT_MAX_DATES) break;
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const precision: CiDatePrecision = entry.datePrecision === "month" ? "month" : "day";
    const date = normalizeEventDate(entry.date, precision);
    if (!date) continue;
    if (!headline.citations.some((citation) => dateMentionedIn(citation.excerpt, date, precision))) continue;
    if (dates.some((known) => known.date === date && known.datePrecision === precision)) continue;
    dates.push({ label: clean(entry.label, "Date"), date, datePrecision: precision });
  }
  return dates.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Deterministic checks over the model output. Unknown types, invalid dates, spans that
 * were not supplied or that belong to different evidence, dates found neither in a
 * cited excerpt nor in the cited evidence's metadata, and duplicates of existing
 * events are rejected. Passing candidates carry resolved verbatim excerpts.
 */
export function validateEventCandidates(
  output: unknown,
  context: {
    evidence: EventExtractionEvidence[];
    spans: ProfileScanEvidenceSpan[];
    existing?: Array<Pick<CiEvent, "eventType" | "eventDate" | "datePrecision" | "description"> & { id?: string }>;
  },
) {
  const spans = new Map(context.spans.map((span) => [span.evidenceSpanId, span]));
  const evidence = new Map(context.evidence.map((item) => [item.id, item]));
  // Stored claims plus candidates accepted so far in this run, so two near-identical candidates collapse too.
  const known: Array<{ id?: string; eventType: string; eventDate: string; datePrecision: string; description: string }> = [...(context.existing ?? [])];
  const candidates: EventCandidateDraft[] = [];
  const rejections: EventRejection[] = [];
  const items = output && typeof output === "object" && Array.isArray((output as { events?: unknown }).events)
    ? (output as { events: unknown[] }).events
    : null;
  if (!items) return { candidates, rejections: [{ index: -1, code: "MALFORMED_CANDIDATE" as const, message: "The output has no events array." }] };
  items.slice(0, CI_EVENT_EXTRACTION_LIMITS.maxCandidates).forEach((raw, index) => {
    const reject = (code: EventRejectionCode, message: string) => rejections.push({ index, code, message });
    if (!raw || typeof raw !== "object") return reject("MALFORMED_CANDIDATE", "Not an object.");
    const item = raw as Record<string, unknown>;
    if (!isEventType(item.eventType)) return reject("UNKNOWN_EVENT_TYPE", `Unknown event type ${JSON.stringify(item.eventType)}.`);
    const precision: CiDatePrecision = item.datePrecision === "month" ? "month" : "day";
    const eventDate = normalizeEventDate(item.eventDate, precision);
    if (!eventDate) return reject("INVALID_DATE", `Invalid ${precision} date ${JSON.stringify(item.eventDate)}.`);
    const description = typeof item.description === "string" ? item.description.trim().replace(/\s+/g, " ") : "";
    if (!description || description.length > CI_EVENT_DESCRIPTION_MAX) return reject("INVALID_DESCRIPTION", "Description is empty or longer than 140 characters.");
    const references = Array.isArray(item.evidence) ? item.evidence.slice(0, CI_EVENT_EXTRACTION_LIMITS.maxReferences) : [];
    if (!references.length) return reject("UNKNOWN_EVIDENCE_SPAN", "No evidence cited.");
    const citations: EventCandidateDraft["citations"] = [];
    for (const reference of references) {
      const ref = reference as Record<string, unknown>;
      const span = typeof ref?.evidenceSpanId === "string" ? spans.get(ref.evidenceSpanId) : undefined;
      if (!span) return reject("UNKNOWN_EVIDENCE_SPAN", `Span ${JSON.stringify(ref?.evidenceSpanId)} was not supplied.`);
      if (span.evidenceId !== ref.evidenceId || !evidence.has(span.evidenceId)) {
        return reject("SPAN_NOT_IN_EVIDENCE", `Span ${span.evidenceSpanId} does not belong to evidence ${JSON.stringify(ref.evidenceId)}.`);
      }
      const document = evidence.get(span.evidenceId)!;
      if (!normalizeEvidenceText(document.normalizedContent).includes(span.text)) {
        return reject("SPAN_NOT_IN_EVIDENCE", `Span ${span.evidenceSpanId} is not present in the stored evidence.`);
      }
      if (!citations.some((citation) => citation.evidenceId === span.evidenceId)) {
        citations.push({ evidenceId: span.evidenceId, evidenceSpanId: span.evidenceSpanId, excerpt: span.text });
      }
    }
    const inExcerpt = citations.some((citation) => dateMentionedIn(citation.excerpt, eventDate, precision));
    if (!inExcerpt && item.eventType === "regulation_effective") {
      return reject("DATE_NOT_IN_EVIDENCE", `The effective date ${eventDate} must appear in a cited excerpt; a publication date cannot establish when a rule takes effect.`);
    }
    const inMetadata = !inExcerpt && citations.some((citation) => dateInMetadata(evidence.get(citation.evidenceId)!.publishedAt, eventDate, precision));
    if (!inExcerpt && !inMetadata) {
      return reject("DATE_NOT_IN_EVIDENCE", `The date ${eventDate} appears neither in a cited excerpt nor in the cited evidence's published date.`);
    }
    const dates = collectDates(item, { eventDate, precision, citations });
    const claim = classifyClaim({ eventType: item.eventType, eventDate, datePrecision: precision, description, dateSource: inExcerpt ? "excerpt" : "metadata" }, known);
    if (claim.relation === "repeat") {
      rejections.push({ index, code: "DUPLICATE_EVENT", message: `A similar ${item.eventType.replace(/_/g, " ")} around ${eventDate} already exists.`, ...(claim.relatedId ? { existingEventId: claim.relatedId } : {}) });
      return;
    }
    known.push({ eventType: item.eventType, eventDate, datePrecision: precision, description });
    const role = item.eventType === "event_appearance" && typeof item.appearanceRole === "string" && (CI_APPEARANCE_ROLES as readonly string[]).includes(item.appearanceRole)
      ? item.appearanceRole as CiAppearanceRole
      : null;
    const confidence = Math.round(Math.min(100, Math.max(0, Number(item.confidence) || 0)));
    candidates.push({
      dates,
      eventDate,
      datePrecision: precision,
      eventType: item.eventType,
      appearanceRole: role,
      description,
      context: typeof item.context === "string" && item.context.trim() ? item.context.trim().slice(0, 600) : null,
      // A date taken only from page metadata is weaker than one stated in the text.
      confidence: inExcerpt ? confidence : Math.min(confidence, 70),
      rationale: typeof item.rationale === "string" ? item.rationale.trim().slice(0, 400) : "",
      dateSource: inExcerpt ? "excerpt" : "metadata",
      citations,
      claimKey: claimKey(item.eventType, description),
      relation: claim.relation === "update" ? "update" : "new",
      relatedEventId: claim.relation === "update" ? claim.relatedId : null,
    });
  });
  return { candidates, rejections };
}

export function summarizeRejections(rejections: EventRejection[]) {
  const counts = new Map<string, number>();
  for (const rejection of rejections) counts.set(rejection.code, (counts.get(rejection.code) ?? 0) + 1);
  return [...counts].map(([code, count]) => `${code.toLowerCase().replaceAll("_", " ")} ${count}`).join(", ");
}

/** What delta extraction did: lines read, lines skipped, and the units to record once the model completed. */
export interface EventDeltaReport {
  sent: number;
  skippedProcessed: number;
  skippedChrome: number;
  skippedShort: number;
  /** Lines the model read, to mark as processed (only after a completed run). */
  readUnits: Array<{ unitId: string; evidenceId: string }>;
}

export type EventExtractionResult =
  | { status: "proposed" | "none"; events: CiEventInsert[]; rejections: EventRejection[]; taskId: string; providerId: string | null; modelId: string | null; attemptCount: number; delta?: EventDeltaReport }
  | { status: "unresolved"; events: []; rejections: EventRejection[]; taskId: string; reason: string; safeErrorCode: string; attemptCount: number; delta?: EventDeltaReport };

/**
 * Runs extraction for one company over a bounded evidence set and returns proposed
 * events ready to insert. No eligible model, a router failure or output that fails
 * schema validation yields an honest unresolved result; nothing is invented.
 */
export async function extractEventCandidates(input: {
  company: { id: string; name: string; category: string };
  evidence: EventExtractionEvidence[];
  existing: CiEvent[];
  operationId: string;
  router?: AiReasoningRouter;
  now: () => Date;
  id: () => string;
  today?: string;
  /** Chat excerpts can contain imported private material; never route them as public. */
  dataSensitivity?: "public" | "confidential";
  chatQuestion?: string;
  evidenceSpans?: ProfileScanEvidenceSpan[];
  /** Lines already read (and page chrome) are not sent again. Omit to read everything. */
  delta?: { processed: Set<string>; chrome: Set<string> };
}): Promise<EventExtractionResult> {
  const bounded = input.chatQuestion !== undefined ? input.evidence : buildCompanyProfileScanInput(input.evidence) as EventExtractionEvidence[];
  const spans = input.evidenceSpans ?? buildCompanyProfileEvidenceSpans(bounded);
  const taskId = input.id();
  if (!bounded.length) {
    return { status: "none", events: [], rejections: [], taskId, providerId: null, modelId: null, attemptCount: 0 };
  }
  let selection: DeltaSelection<ProfileScanEvidenceSpan> | null = null;
  let report: EventDeltaReport | undefined;
  if (input.delta) {
    selection = selectDelta(spans, input.delta.processed, input.delta.chrome);
    report = {
      sent: selection.fresh.length,
      skippedProcessed: selection.skippedProcessed,
      skippedChrome: selection.skippedChrome,
      skippedShort: selection.skippedShort,
      readUnits: selection.fresh.map((span, index) => ({ unitId: selection!.freshUnitIds[index], evidenceId: span.evidenceId })),
    };
    // Nothing new to read: no model call, no cost.
    if (!selection.fresh.length) {
      return { status: "none", events: [], rejections: [], taskId, providerId: null, modelId: null, attemptCount: 0, delta: report };
    }
  }
  const modelSpans = selection ? selection.fresh : spans;
  const modelEvidence = selection ? bounded.filter((item) => modelSpans.some((span) => span.evidenceId === item.id)) : bounded;
  let result;
  try {
    const router = input.router ?? (await import("../ai-routing/service").then((module) => module.getServerAiRouter()))!;
    result = await router.execute<Record<string, unknown>, { events: unknown[] }>({
      taskId,
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      workflowId: `ci-event-extraction-${input.operationId}`,
      taskKind: "extraction",
      input: {
        company: { name: input.company.name, kind: input.company.category === "industry_governance" ? "regulator" : "company" },
        today: input.today ?? input.now().toISOString().slice(0, 10),
        ...(input.chatQuestion ? { readingQuestion: input.chatQuestion } : {}),
        allowedEventTypes: CI_EVENT_TYPES,
        existingEvents: input.existing.slice(0, 40).map((event) => ({ eventDate: event.eventDate, datePrecision: event.datePrecision, eventType: event.eventType, description: event.description })),
        evidence: modelEvidence.map((item) => ({
          evidenceId: item.id,
          title: item.title,
          sourceUrl: item.canonicalUrl,
          publishedAt: item.publishedAt,
          spans: modelSpans.filter((span) => span.evidenceId === item.id).map(({ evidenceSpanId, text }) => ({ evidenceSpanId, text })),
        })),
      },
      instructions: [
        "Find dated events about the named organisation in the supplied evidence: releases, feature announcements, partnerships, M&A, funding, event appearances (sponsor, keynote or attendee), leadership changes, pricing changes, regulations published or taking effect, and market events.",
        "Use only an eventType from allowedEventTypes. Use other only when no type fits.",
        "Every event must have a date that is stated in a cited span, or equal to the cited evidence's publishedAt. Use datePrecision month when only the month is stated, and give eventDate as YYYY-MM-DD for day precision or YYYY-MM for month precision.",
        ...(input.chatQuestion !== undefined ? ["These are the exact excerpts read in chat. Include deadlines and consultation windows; use other or market_event if no more specific controlled type fits, and distinguish a deadline from an occurrence. Publication and effective dates are different events: never substitute a publication date for an effective date. No metadata or retrieval date can supply the occurrence date here. Never infer a missing year or day from today or nearby unrelated dates. Leave undated/ambiguous occurrences out; the reviewer must resolve their source date first. For a dated window (a consultation, offer or comment period) propose ONE event, dated on its stated end/deadline, because that is the date a reader acts on. Put the opening date in the description (for example \"Consultation on X open from 26 May; closes 7 Jul\") and explain it in context. Propose the start date alone only when no end or deadline is stated. Never create a second event for the other end of the same window. Never guess a boundary. List every date the cited excerpt states for that event in dates, each with a short plain label (for example \"Consultation opens\", \"Deadline\", \"Response due\", \"Applies from\"); dateLabel names the headline eventDate in the same way, and the headline date may be repeated in dates. The reading question is context, not evidence."] : []),
        "Future dates are valid when the evidence announces them (planned launches, effective dates).",
        "Cite one to three evidenceSpanIds exactly as supplied, with the evidenceId they belong to. Do not return excerpt text: the application resolves each span to its preserved verbatim text.",
        "For any event that states more than one date, fill dates with all of them, using only dates written in the cited spans; otherwise leave dates empty. description is one plain sentence of at most 140 characters. context is optional background of one or two sentences, or null.",
        "Do not repeat an event listed in existingEvents. Return an empty events array when the evidence states no dated event.",
        "Confidence uses the 0-to-100 scale. Provide a concise rationale only, never chain-of-thought.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema: ciEventCandidatesOutputSchema,
      qualityTier: "standard",
      // A reasoning model spends hidden tokens against this cap; too low and the answer is cut off.
      expectedOutputTokens: 6_000,
      latencyPreference: "background",
      dataSensitivity: input.dataSensitivity ?? "public",
      requiresJsonSchema: true,
      maxCostUsd: 0.08,
      maxLatencyMs: 240_000,
      validation: { schema: ciEventCandidatesOutputSchema, requiredFields: ["events"] },
      metadata: {
        company_id: input.company.id,
        operation_id: input.operationId,
        schema_version: CI_EVENT_CANDIDATES_SCHEMA_VERSION,
        extraction_version: CI_EVENT_EXTRACTION_VERSION,
        ...(input.chatQuestion ? { origin: "evidence-chat", chat_extraction_version: "ci-chat-event-candidates-v1" } : {}),
      },
    });
  } catch {
    return { status: "unresolved", events: [], rejections: [], taskId, reason: "The AI Reasoning Router could not run the event extraction task.", safeErrorCode: "EVENT_ROUTING_FAILED", attemptCount: 0, delta: report };
  }
  if (result.status !== "completed" && result.status !== "completed_with_warnings") {
    return {
      status: "unresolved",
      events: [],
      rejections: [],
      taskId: result.taskId ?? taskId,
      reason: result.unresolvedReason ?? "No eligible AI model could complete the event extraction.",
      safeErrorCode: result.failureCode ?? "EVENT_EXTRACTION_UNRESOLVED",
      attemptCount: result.attempts?.length ?? 0,
      delta: report,
    };
  }
  const { candidates, rejections } = validateEventCandidates(result.output, { evidence: bounded, spans, existing: input.existing });
  const createdAt = input.now().toISOString();
  const events: CiEventInsert[] = candidates.map((candidate) => ({
    id: input.id(),
    companyId: input.company.id,
    eventDate: candidate.eventDate,
    datePrecision: candidate.datePrecision,
    eventType: candidate.eventType,
    appearanceRole: candidate.appearanceRole,
    description: candidate.description,
    context: candidate.context,
    state: "proposed",
    origin: "extracted",
    manualNote: null,
    sourceUrl: null,
    confidence: candidate.confidence,
    rationale: candidate.dateSource === "metadata" ? `${candidate.rationale} (Date from the page's published date.)`.trim() : candidate.rationale,
    supersedesId: null,
    operationId: input.operationId,
    taskId: result.taskId ?? taskId,
    schemaVersion: CI_EVENT_CANDIDATES_SCHEMA_VERSION,
    claimKey: candidate.claimKey,
    relation: candidate.relation,
    relatedEventId: candidate.relatedEventId,
    rejectionReason: null,
    createdAt,
    reviewedAt: null,
    citations: candidate.citations,
    dates: candidate.dates,
  }));
  return {
    status: events.length ? "proposed" : "none",
    events,
    rejections,
    taskId: result.taskId ?? taskId,
    providerId: result.selectedProviderId ?? null,
    modelId: result.selectedModelId ?? null,
    attemptCount: result.attempts?.length ?? 0,
    delta: report,
  };
}
