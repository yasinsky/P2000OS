import type { AiReasoningRouter } from "../ai-routing/router";
import { CI_PROFILE_SCAN_QUOTA_SCOPE } from "../ai-routing/quota-advisor";
import { boilerplateEnabled, pageLineKeys, withoutRepeatedLines } from "./boilerplate";
import { addedDetail, RESTATEMENT_MIN_SHARE, sharedShare } from "./signal-detail";
import { recordDecision, type FeedbackSink } from "./feedback";
import { markProcessed, type EvidenceProductStore } from "./evidence-products";
import {
  buildCompanyProfileEvidenceSpans,
  classifyDiscoverySource,
  evidenceReferenceSchema,
  type ProfileScanEvidenceDocument,
} from "./profile-scan";
import {
  CI_BUYING_STAGE_SLUGS,
  stagePrior,
} from "./stage-prior";
import {
  CI_SIGNAL_EXTRACTION_VERSION,
  CI_SIGNAL_FREE_TEXT_RELATIONS,
  CI_SIGNAL_INSTRUCTION_VERSION,
  CI_SIGNAL_OPERATION_TYPE,
  CI_SIGNAL_RELATION_TYPES,
  CI_SIGNAL_SCHEMA_VERSION,
  normalizeSignalStatement,
  type CiSignalRelationType,
} from "./signals-vocabulary";
import {
  CI_MODULE_ID,
  CI_REJECTION_REASONS,
  CI_TAXONOMY,
  CiValidationError,
  type CiCompany,
  type CiCompanySuggestionEvidence,
  type CiOperation,
  type CiReviewDecisionList,
  type CiSignalCandidate,
} from "./types";
import { boundedText, normalizePublicUrl } from "./validation";
import { listingDocument, selectWindows } from "./evidence-windows";
import { historyCutoff, outsideHistory } from "./history-cutoff";
import { LISTING_READ_MODE, type PageType } from "./page-type";

/**
 * Signal extraction (signals PRD, plan 5.D). A signal is a statement made meaningful by
 * typed context relations. Every signal cites evidence spans that the application resolves
 * server-side from an evidenceSpanId, so the stored excerpt is always verbatim evidence.
 * All relation values come from controlled lists. The same claim seen on another page is
 * corroboration (an occurrence row), never a second signal.
 */

export { CI_SIGNAL_EXTRACTION_VERSION, CI_SIGNAL_INSTRUCTION_VERSION, CI_SIGNAL_SCHEMA_VERSION };

export const CI_SIGNAL_LIMITS = { maxCandidates: 12, maxReferences: 8, maxRelations: 8, maxMatchContext: 200 } as const;

// --- Storage rows --------------------------------------------------------------

export interface SignalEvidenceRef {
  evidenceId: string;
  spanId: string;
  excerpt: string;
  claim: string | null;
  sourceUrl: string;
}

export interface SignalRelationRow {
  relationType: CiSignalRelationType;
  value: string;
  refId: string | null;
}

export interface SignalInsert {
  id: string;
  companyId: string;
  statement: string;
  normalizedStatement: string;
  claimType: 1 | 2 | 3 | 4;
  confidence: number;
  rationale: string;
  stagePrior: string | null;
  stageAi: string | null;
  operationId: string;
  scanId: string | null;
  matchesSignalId: string | null;
  providerId: string | null;
  modelId: string | null;
  createdAt: string;
  evidence: SignalEvidenceRef[];
  relations: SignalRelationRow[];
}

export interface AcceptedSignalSummary {
  id: string;
  statement: string;
  normalizedStatement: string;
}

export interface StoredSignalCandidate {
  id: string;
  companyId: string;
  operationId: string;
  statement: string;
  claimType: 1 | 2 | 3 | 4;
  confidence: number;
  rationale: string;
  matchesSignalId: string | null;
  stagePrior: string | null;
  stageAi: string | null;
  providerId: string | null;
  modelId: string | null;
  createdAt: string;
  evidence: SignalEvidenceRef[];
  relations: SignalRelationRow[];
}

type OperationUpdate = Partial<Pick<CiOperation,
  "state" | "stage" | "completedUnits" | "totalUnits" | "message" | "safeErrorCode" | "retryable" | "startedAt" | "heartbeatAt" | "completedAt" | "resultRoute">>;

/** The persistence the extraction and review need; satisfied by the D1 repositories. */
export interface SignalStore extends FeedbackSink, EvidenceProductStore {
  createOperation(input: Omit<CiOperation, "companyName">): Promise<unknown>;
  updateOperation(operationId: string, update: OperationUpdate): Promise<unknown>;
  listAcceptedSignalsForMatching(companyId: string): Promise<AcceptedSignalSummary[]>;
  listPersonaTitles(): Promise<Array<{ id: string; title: string }>>;
  listSignalCorrections?(companyId: string): Promise<SignalCorrections>;
  /** null when the timeline tables do not exist, so no event relation can be verified. */
  listEventIds(companyId: string): Promise<Set<string> | null>;
  insertSignalCandidates(rows: SignalInsert[]): Promise<void>;
  addSignalOccurrences(signalId: string, refs: SignalEvidenceRef[], now: string): Promise<number>;
  listProposedSignalsForSet(companyId: string, setId: string): Promise<StoredSignalCandidate[]>;
  /** Every proposed signal of the company across open sets, with evidence and relations. */
  listProposedSignalsForCompany?(companyId: string): Promise<StoredSignalCandidate[]>;
  /** Proposed signals of every open review set, so a new run does not queue the same claim again. */
  listPendingSignalsForMatching?(companyId: string): Promise<AcceptedSignalSummary[]>;
  decideSignal(input: {
    id: string;
    state: "accepted" | "edited" | "rejected";
    statement?: string;
    normalizedStatement?: string;
    originalStatement?: string;
    rejectionReason?: string | null;
    mergedIntoId?: string | null;
    reviewedAt: string;
  }): Promise<void>;
  countProposedSignals(setId: string): Promise<number>;
  /** Writes a fuller wording into an accepted signal (the old wording is kept) and adds relations it did not have. */
  enrichSignal(signalId: string, input: { statement: string; normalizedStatement: string; relations: SignalRelationRow[]; reviewedAt: string }): Promise<void>;
  /** Hash of the text read in each window of each page; absent in test doubles, which means nothing was read. */
  /** Pages of the same company captured earlier than this evidence, for dropping site-wide repeats. */
  listEarlierPages?(evidenceId: string): Promise<string[]>;
  listSignalCoverage?(evidenceIds: string[]): Promise<Map<string, Map<number, string>>>;
  /** Items of the pages that are listings of articles; absent in test doubles, which means every page is read as prose. */
  listListingItems?(evidenceIds: string[]): Promise<Map<string, { pageType: string; items: Array<{ title: string; dateIso: string | null; teaser: string }> }>>;
  /** Names of the products on the company profile; help and forum indexes are read only for items about them. */
  listProductNames?(company: { id: string; name: string; productUrls: string[] }): Promise<string[]>;
  markSignalCoverage?(rows: Array<{ evidenceId: string; windowIndex: number; hash: string }>, operationId: string, now: string): Promise<void>;
}

// --- Schema --------------------------------------------------------------------

function signalCandidateSchema() {
  return {
    type: "object",
    required: ["statement", "claimType", "confidence", "rationale", "relations", "matchesSignalId", "evidenceReferences"],
    additionalProperties: false,
    properties: {
      statement: { type: "string", minLength: 1, maxLength: 400 },
      claimType: { type: "integer", enum: [1, 2, 3, 4] },
      confidence: { type: "number", minimum: 0, maximum: 100 },
      rationale: { type: "string", minLength: 1, maxLength: 500 },
      relations: {
        type: "array",
        maxItems: CI_SIGNAL_LIMITS.maxRelations,
        items: {
          type: "object",
          required: ["relationType", "value"],
          additionalProperties: false,
          properties: {
            relationType: { type: "string", enum: [...CI_SIGNAL_RELATION_TYPES] },
            value: { type: "string", minLength: 1, maxLength: 200 },
          },
        },
      },
      matchesSignalId: {
        anyOf: [
          { type: "string", maxLength: 100 },
          { type: "null" },
        ],
      },
      evidenceReferences: { type: "array", minItems: 1, maxItems: CI_SIGNAL_LIMITS.maxReferences, items: evidenceReferenceSchema },
    },
  } as const;
}

/** Item schema for the signalCandidates array; embedded into the knowledge extraction task. */
export const ciSignalCandidateItemSchema = signalCandidateSchema();

/** Output schema for a signals-only task (backfill from existing evidence). */
export const ciSignalOutputSchema = {
  type: "object",
  required: ["signalCandidates"],
  additionalProperties: false,
  properties: {
    signalCandidates: { type: "array", maxItems: CI_SIGNAL_LIMITS.maxCandidates, items: ciSignalCandidateItemSchema },
  },
} as const;

export const CI_SIGNAL_INSTRUCTIONS = [
  "pastCorrections holds this team's earlier decisions: do not propose statements like the rejected ones, follow the wording of the edited ones, and treat notes as context about the company.",
  "Also return up to twelve signalCandidates: concise declarative market statements that become meaningful through their context.",
  "A signal is a claim tied to who it addresses or when it applies. Return a signal only when the evidence links the claim to at least one of: a role, a persona, a market segment, a geography, a time period, a buying stage, a topic, or an event. A statement with no such link is plain text, not a signal.",
  "claimType: 1 a verifiable fact (dates, versions, published prices, legal entities), 2 the company's own self-description or promise, 3 a third party's experience (a review or testimonial), 4 opinion or speculation.",
  "relations use only these relationType values: role, persona, segment, geography, time_context, buying_stage, taxonomy_term, event. buying_stage values must be one of the supplied buyingStages slugs. taxonomy_term values must be one of the supplied taxonomy slugs. persona values must be one of the supplied persona titles exactly. event values must be one of the supplied event ids. role, segment, geography and time_context are short free text taken from the evidence.",
  "If a signal restates one of the supplied acceptedSignals (same claim, possibly worded differently), set matchesSignalId to that signal's id exactly as supplied; otherwise set it to null. Do not invent ids.",
  "Every signal cites one or more supplied evidence spans using evidenceSpanId exactly as supplied. Do not return excerpt text; the application resolves each evidenceSpanId to its verbatim text.",
  "Make every signal complete on the first reading. When the page states them, the statement names who said it and what kind of organisation or role they are, the date it was published or applies (as YYYY-MM-DD), and where it appeared. Never leave out a stated date, speaker or descriptor, and never add one the page does not state. When a page gives several separate facts, return each as its own signal rather than one vague summary.",
  "A page titled as a list of articles has one span per article title, with the page's published date for it in published. Use the title and date to say what was published and when; the article itself is read from its own page when it is new, so do not guess its content.",
  "A page titled as a list of entries is a changelog: each span is an entry's title and its opening lines, where the most important change comes first. Say what was released (a new feature, an extension, an integration, a fix) and when; do not guess what the rest of the entry says. A page titled as a list of items about the company's products is a help or forum index: report only what the titles and opening lines state about those products.",
  "historyCutoff is the oldest day that counts. Do not return a signal about something dated before it; older release notes and news are history. A signal with no date may still be a standing fact.",
  "If the same claim appears on several supplied pages, return it once and cite a span from each page.",
  "Confidence uses the 0-to-100 scale. Return an empty signalCandidates array when the evidence supports none.",
].join(" ");

export function signalPromptInput(context: SignalContext, now: Date = new Date()) {
  return {
    historyCutoff: historyCutoff(now),
    acceptedSignals: context.acceptedSignals.slice(0, CI_SIGNAL_LIMITS.maxMatchContext).map((signal) => ({ id: signal.id, statement: signal.statement })),
    buyingStages: [...CI_BUYING_STAGE_SLUGS],
    taxonomy: CI_TAXONOMY.map(([slug]) => slug),
    personaTitles: context.personas.map((persona) => persona.title),
    eventIds: context.eventIds ? [...context.eventIds].slice(0, 80) : [],
    pastCorrections: context.corrections,
  };
}

// --- Validation ----------------------------------------------------------------

export interface SignalContext {
  acceptedSignals: AcceptedSignalSummary[];
  /** Candidates already waiting for review in other sets of this company. */
  pendingSignals?: AcceptedSignalSummary[];
  personas: Array<{ id: string; title: string }>;
  eventIds: Set<string> | null;
  /** What this workspace corrected before, so the same mistakes are not repeated. */
  corrections: SignalCorrections;
}

export interface SignalCorrections {
  rejected: string[];
  edited: Array<{ from: string; to: string }>;
  notes: string[];
}

export const noCorrections = (): SignalCorrections => ({ rejected: [], edited: [], notes: [] });

export function correctionCount(corrections: SignalCorrections) {
  return corrections.rejected.length + corrections.edited.length + corrections.notes.length;
}

export async function loadSignalContext(store: SignalStore, companyId: string): Promise<SignalContext> {
  const [acceptedSignals, pendingSignals, personas, eventIds, corrections] = await Promise.all([
    store.listAcceptedSignalsForMatching(companyId),
    store.listPendingSignalsForMatching?.(companyId).catch(() => []) ?? [],
    store.listPersonaTitles().catch(() => []),
    store.listEventIds(companyId).catch(() => null),
    store.listSignalCorrections?.(companyId).catch(noCorrections) ?? noCorrections(),
  ]);
  return { acceptedSignals, pendingSignals, personas, eventIds, corrections };
}

export type SignalRejectionCode =
  | "INVALID_CANDIDATE"
  | "INVALID_STATEMENT"
  | "INVALID_CLAIM_TYPE"
  | "INVALID_CONFIDENCE"
  | "INVALID_EVIDENCE_REFERENCES"
  | "UNKNOWN_EVIDENCE"
  | "UNKNOWN_EVIDENCE_SPAN"
  | "SOURCE_URL_MISMATCH"
  | "INVALID_RELATION"
  | "UNKNOWN_RELATION_TYPE"
  | "UNKNOWN_BUYING_STAGE"
  | "UNKNOWN_TAXONOMY_TERM"
  | "UNKNOWN_PERSONA"
  | "UNKNOWN_EVENT"
  | "OUTSIDE_HISTORY_WINDOW";

export interface SignalRejection {
  index: number;
  code: SignalRejectionCode;
  path: string;
  statement: string | null;
}

export interface AutoLinkedSignal {
  signalId: string;
  statement: string;
  refs: SignalEvidenceRef[];
  /** True when the model proposed the match and the wording differs only cosmetically. */
  reworded?: boolean;
  /** The match is a candidate still waiting for review, not an accepted signal: evidence joins that candidate. */
  pending?: boolean;
}

export interface SignalValidationResult {
  /** New candidates for the review queue (batch duplicates already merged). */
  candidates: SignalInsert[];
  /** Exact-normalized matches of accepted signals, and rewordings of them: occurrences added without a review. */
  autoLinked: AutoLinkedSignal[];
  /** Candidates dropped deterministically, with the reason. Reported, never silent. */
  rejected: SignalRejection[];
}

function normalizedKey(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The accepted signal a proposal mostly restates, if any. */
function closestAccepted(accepted: AcceptedSignalSummary[], statement: string) {
  let best: AcceptedSignalSummary | undefined;
  let bestShare = RESTATEMENT_MIN_SHARE;
  for (const signal of accepted) {
    const share = sharedShare(signal.statement, statement);
    if (share >= bestShare) { best = signal; bestShare = share; }
  }
  return best;
}

function permittedUrls(document: ProfileScanEvidenceDocument) {
  return (document.sourceUrls?.length ? document.sourceUrls : [document.canonicalUrl]).flatMap((url) => {
    try {
      return [normalizePublicUrl(url)];
    } catch {
      return [];
    }
  });
}

/**
 * Validates raw model output deterministically. Evidence spans resolve to stored text;
 * relations must come from the controlled lists; unknown anything is rejected, not repaired.
 */
export function validateSignalCandidates(
  raw: unknown,
  input: {
    evidence: ProfileScanEvidenceDocument[];
    companyId: string;
    operationId: string;
    scanId?: string | null;
    context: SignalContext;
    id: () => string;
    createdAt: string;
    provider?: { providerId: string | null; modelId: string | null };
    /** Link a model-proposed match without review when only the wording differs. On unless switched off. */
    absorbRewordings?: boolean;
  },
): SignalValidationResult {
  const result: SignalValidationResult = { candidates: [], autoLinked: [], rejected: [] };
  if (!Array.isArray(raw)) return result;
  const evidenceById = new Map(input.evidence.map((item) => [item.id, item]));
  const spans = new Map(buildCompanyProfileEvidenceSpans(input.evidence).map((span) => [span.evidenceSpanId, span]));
  const stageSlugs = new Set<string>(CI_BUYING_STAGE_SLUGS);
  const topicSlugs = new Set<string>(CI_TAXONOMY.map(([slug]) => slug));
  const personasByTitle = new Map(input.context.personas.map((persona) => [normalizedKey(persona.title), persona]));
  const acceptedById = new Map(input.context.acceptedSignals.map((signal) => [signal.id, signal]));
  const acceptedByNormalized = new Map(input.context.acceptedSignals.map((signal) => [signal.normalizedStatement, signal]));
  const batch = new Map<string, SignalInsert>();
  const autoLinked = new Map<string, AutoLinkedSignal>();

  for (const [index, item] of raw.slice(0, CI_SIGNAL_LIMITS.maxCandidates).entries()) {
    const path = `$.signalCandidates[${index}]`;
    const reject = (code: SignalRejectionCode, at = path, statement: string | null = null) => {
      result.rejected.push({ index, code, path: at, statement });
    };
    if (!item || typeof item !== "object") { reject("INVALID_CANDIDATE"); continue; }
    const candidate = item as Record<string, unknown>;
    let statement: string;
    try {
      statement = boundedText(candidate.statement, "Signal statement", { required: true, max: 400 });
    } catch {
      reject("INVALID_STATEMENT", `${path}.statement`);
      continue;
    }
    const claimType = Number(candidate.claimType);
    if (![1, 2, 3, 4].includes(claimType)) { reject("INVALID_CLAIM_TYPE", `${path}.claimType`, statement); continue; }
    const confidence = Number(candidate.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 100) { reject("INVALID_CONFIDENCE", `${path}.confidence`, statement); continue; }
    let rationale = "";
    try {
      rationale = boundedText(candidate.rationale, "Signal rationale", { required: true, max: 500 });
    } catch {
      reject("INVALID_STATEMENT", `${path}.rationale`, statement);
      continue;
    }

    // Evidence: every reference resolves to a stored span; the excerpt is the stored text.
    const rawRefs = candidate.evidenceReferences;
    if (!Array.isArray(rawRefs) || rawRefs.length < 1 || rawRefs.length > CI_SIGNAL_LIMITS.maxReferences) {
      reject("INVALID_EVIDENCE_REFERENCES", `${path}.evidenceReferences`, statement);
      continue;
    }
    const refs: SignalEvidenceRef[] = [];
    let refFailure: { code: SignalRejectionCode; path: string } | null = null;
    for (const [refIndex, rawRef] of rawRefs.entries()) {
      const refPath = `${path}.evidenceReferences[${refIndex}]`;
      const ref = rawRef && typeof rawRef === "object" ? rawRef as Record<string, unknown> : null;
      const document = ref && typeof ref.evidenceId === "string" ? evidenceById.get(ref.evidenceId) : undefined;
      if (!ref || !document) { refFailure = { code: "UNKNOWN_EVIDENCE", path: `${refPath}.evidenceId` }; break; }
      const span = typeof ref.evidenceSpanId === "string" ? spans.get(ref.evidenceSpanId) : undefined;
      if (!span || span.evidenceId !== document.id) { refFailure = { code: "UNKNOWN_EVIDENCE_SPAN", path: `${refPath}.evidenceSpanId` }; break; }
      let sourceUrl: string;
      try {
        sourceUrl = normalizePublicUrl(String(ref.sourceUrl));
      } catch {
        refFailure = { code: "SOURCE_URL_MISMATCH", path: `${refPath}.sourceUrl` };
        break;
      }
      if (!permittedUrls(document).includes(sourceUrl)) { refFailure = { code: "SOURCE_URL_MISMATCH", path: `${refPath}.sourceUrl` }; break; }
      let claim: string | null = null;
      try {
        claim = boundedText(ref.claim, "Evidence claim", { max: 800 }) || null;
      } catch {
        claim = null;
      }
      if (!refs.some((existing) => existing.evidenceId === document.id && existing.spanId === span.evidenceSpanId)) {
        refs.push({ evidenceId: document.id, spanId: span.evidenceSpanId, excerpt: span.text, claim, sourceUrl });
      }
    }
    if (refFailure) { reject(refFailure.code, refFailure.path, statement); continue; }

    // Relations: controlled values only.
    const relations: SignalRelationRow[] = [];
    let relationFailure: { code: SignalRejectionCode; path: string } | null = null;
    const rawRelations = Array.isArray(candidate.relations) ? candidate.relations.slice(0, CI_SIGNAL_LIMITS.maxRelations) : [];
    for (const [relationIndex, rawRelation] of rawRelations.entries()) {
      const relationPath = `${path}.relations[${relationIndex}]`;
      const relation = rawRelation && typeof rawRelation === "object" ? rawRelation as Record<string, unknown> : null;
      const type = relation?.relationType;
      const value = typeof relation?.value === "string" ? relation.value.trim() : "";
      if (!relation || typeof type !== "string" || !(CI_SIGNAL_RELATION_TYPES as readonly string[]).includes(type)) {
        relationFailure = { code: "UNKNOWN_RELATION_TYPE", path: `${relationPath}.relationType` };
        break;
      }
      if (!value || value.length > 200) { relationFailure = { code: "INVALID_RELATION", path: `${relationPath}.value` }; break; }
      const relationType = type as CiSignalRelationType;
      let stored: SignalRelationRow | null = null;
      if ((CI_SIGNAL_FREE_TEXT_RELATIONS as readonly string[]).includes(relationType)) {
        stored = { relationType, value, refId: null };
      } else if (relationType === "buying_stage") {
        if (!stageSlugs.has(value)) { relationFailure = { code: "UNKNOWN_BUYING_STAGE", path: `${relationPath}.value` }; break; }
        stored = { relationType, value, refId: `ci-stage-${value.replaceAll("_", "-")}` };
      } else if (relationType === "taxonomy_term") {
        if (!topicSlugs.has(value)) { relationFailure = { code: "UNKNOWN_TAXONOMY_TERM", path: `${relationPath}.value` }; break; }
        stored = { relationType, value, refId: null };
      } else if (relationType === "persona") {
        const persona = personasByTitle.get(normalizedKey(value));
        if (!persona) { relationFailure = { code: "UNKNOWN_PERSONA", path: `${relationPath}.value` }; break; }
        stored = { relationType, value: persona.title, refId: persona.id };
      } else if (relationType === "event") {
        if (!input.context.eventIds?.has(value)) { relationFailure = { code: "UNKNOWN_EVENT", path: `${relationPath}.value` }; break; }
        stored = { relationType, value, refId: value };
      }
      if (stored && !relations.some((existing) => existing.relationType === stored.relationType && existing.value === stored.value)) {
        relations.push(stored);
      }
    }
    if (relationFailure) { reject(relationFailure.code, relationFailure.path, statement); continue; }

    const normalized = normalizeSignalStatement(statement);
    if (!normalized) { reject("INVALID_STATEMENT", `${path}.statement`); continue; }

    // History: a signal whose stated dates are all older than the cutoff is not queued.
    if (outsideHistory({ statement, timePhrases: relations.filter((relation) => relation.relationType === "time_context").map((relation) => relation.value), now: new Date(input.createdAt) })) {
      reject("OUTSIDE_HISTORY_WINDOW", `${path}.statement`, statement);
      continue;
    }

    // Corroboration. An exact-normalized match of an accepted signal links without review.
    const exact = acceptedByNormalized.get(normalized);
    if (exact) {
      const existing = autoLinked.get(exact.id) ?? { signalId: exact.id, statement: exact.statement, refs: [] };
      for (const ref of refs) {
        if (!existing.refs.some((known) => known.evidenceId === ref.evidenceId && known.spanId === ref.spanId)) existing.refs.push(ref);
      }
      autoLinked.set(exact.id, existing);
      continue;
    }
    // The same claim twice in one run is one candidate with the union of its evidence.
    const duplicate = batch.get(normalized);
    if (duplicate) {
      for (const ref of refs) {
        if (!duplicate.evidence.some((known) => known.evidenceId === ref.evidenceId && known.spanId === ref.spanId)) duplicate.evidence.push(ref);
      }
      for (const relation of relations) {
        if (!duplicate.relations.some((known) => known.relationType === relation.relationType && known.value === relation.value)) duplicate.relations.push(relation);
      }
      duplicate.confidence = Math.max(duplicate.confidence, Math.round(confidence));
      continue;
    }
    // The same claim worded differently twice in one run is still one candidate: only added specifics make a second.
    if (input.absorbRewordings !== false) {
      const sibling = [...batch.values()].find((other) => sharedShare(other.statement, statement) >= RESTATEMENT_MIN_SHARE && addedDetail(other.statement, statement, relations).length === 0);
      if (sibling) {
        for (const ref of refs) {
          if (!sibling.evidence.some((known) => known.evidenceId === ref.evidenceId && known.spanId === ref.spanId)) sibling.evidence.push(ref);
        }
        sibling.confidence = Math.max(sibling.confidence, Math.round(confidence));
        continue;
      }
    }
    // A model-proposed match must name a signal that was supplied; an invented id is dropped.
    const matchId = typeof candidate.matchesSignalId === "string" && acceptedById.has(candidate.matchesSignalId)
      ? candidate.matchesSignalId
      : null;
    // A restatement of an accepted signal (the model said so, or the words overlap) that adds no
    // specifics (number, date, name, geography) adds evidence to it instead of asking a person to compare.
    const matched = matchId ? acceptedById.get(matchId) : closestAccepted(input.context.acceptedSignals, statement);
    if (matched && input.absorbRewordings !== false && addedDetail(matched.statement, statement, relations).length === 0) {
      const existing = autoLinked.get(matched.id) ?? { signalId: matched.id, statement: matched.statement, refs: [], reworded: true };
      for (const ref of refs) {
        if (!existing.refs.some((known) => known.evidenceId === ref.evidenceId && known.spanId === ref.spanId)) existing.refs.push(ref);
      }
      autoLinked.set(matched.id, existing);
      continue;
    }
    // Likewise a rewording of a candidate that an earlier run already queued adds evidence to that candidate.
    const waiting = input.absorbRewordings !== false ? closestAccepted(input.context.pendingSignals ?? [], statement) : undefined;
    if (waiting && addedDetail(waiting.statement, statement, relations).length === 0) {
      const existing = autoLinked.get(waiting.id) ?? { signalId: waiting.id, statement: waiting.statement, refs: [], reworded: true, pending: true };
      for (const ref of refs) {
        if (!existing.refs.some((known) => known.evidenceId === ref.evidenceId && known.spanId === ref.spanId)) existing.refs.push(ref);
      }
      autoLinked.set(waiting.id, existing);
      continue;
    }
    const first = evidenceById.get(refs[0]!.evidenceId)!;
    const prior = stagePrior({ url: first.canonicalUrl, title: first.title });
    batch.set(normalized, {
      id: input.id(),
      companyId: input.companyId,
      statement,
      normalizedStatement: normalized,
      claimType: claimType as 1 | 2 | 3 | 4,
      confidence: Math.round(confidence),
      rationale,
      stagePrior: prior?.slug ?? null,
      stageAi: relations.find((relation) => relation.relationType === "buying_stage")?.value ?? null,
      operationId: input.operationId,
      scanId: input.scanId ?? null,
      matchesSignalId: matchId,
      providerId: input.provider?.providerId ?? null,
      modelId: input.provider?.modelId ?? null,
      createdAt: input.createdAt,
      evidence: refs,
      relations,
    });
  }
  result.candidates = [...batch.values()];
  result.autoLinked = [...autoLinked.values()];
  return result;
}

// --- Operation lifecycle -------------------------------------------------------

export function signalOperationRoute(companyId: string) {
  return `/competitive-intelligence/companies/${companyId}`;
}

export async function beginSignalOperation(
  store: Pick<SignalStore, "createOperation">,
  input: { companyId: string; scanId?: string | null; id: () => string; now: () => Date; initiator?: string; message?: string },
) {
  const operationId = input.id();
  const createdAt = input.now().toISOString();
  await store.createOperation({
    id: operationId,
    operationType: CI_SIGNAL_OPERATION_TYPE,
    parentOperationId: null,
    correlationKey: null,
    retryOfId: null,
    companyId: input.companyId,
    sourceId: null,
    evidenceId: null,
    scanId: input.scanId ?? null,
    analysisId: null,
    proposalId: null,
    briefId: null,
    state: "running",
    stage: "extracting_signals",
    completedUnits: 0,
    totalUnits: 2,
    message: input.message ?? "Extracting signals from the selected evidence.",
    safeErrorCode: null,
    retryable: false,
    attemptCount: 1,
    initiator: input.initiator ?? "system",
    createdAt,
    startedAt: createdAt,
    heartbeatAt: createdAt,
    completedAt: null,
    resultRoute: signalOperationRoute(input.companyId),
    resolvedByOperationId: null,
  });
  return operationId;
}

/** Records an honest unresolved extraction; deterministic stage priors are unaffected. */
export async function failSignalOperation(
  store: Pick<SignalStore, "updateOperation">,
  operationId: string,
  input: { code: string; reason: string; now: () => Date; retryable?: boolean },
) {
  const completedAt = input.now().toISOString();
  await store.updateOperation(operationId, {
    state: "unresolved",
    stage: "unresolved",
    message: input.reason,
    safeErrorCode: input.code,
    retryable: input.retryable ?? true,
    completedAt,
    heartbeatAt: completedAt,
  });
}

export interface SignalSettleResult {
  /** Past corrections this run was given, shown so their effect can be judged. */
  correctionsUsed?: number;
  /** Windows of the supplied pages this run did not reach; read them with another call. */
  windowsLeft?: number;
  operationId: string;
  status: "awaiting_review" | "succeeded" | "unresolved";
  candidateCount: number;
  autoLinkedCount: number;
  /** Of the auto-linked, how many were rewordings of an accepted signal rather than exact repeats. */
  rewordedCount: number;
  occurrencesAdded: number;
  rejected: SignalRejection[];
}

/**
 * Validates the raw signalCandidates array, links exact matches, queues the rest for review
 * and closes the operation. Called by the scan flow (second array of the knowledge task) and
 * by the standalone run.
 */
export async function settleSignalExtraction(
  store: SignalStore,
  input: {
    operationId: string;
    company: Pick<CiCompany, "id">;
    scanId?: string | null;
    evidence: ProfileScanEvidenceDocument[];
    context: SignalContext;
    rawSignals: unknown;
    provider?: { providerId: string | null; modelId: string | null };
    now: () => Date;
    id: () => string;
  },
): Promise<SignalSettleResult> {
  const createdAt = input.now().toISOString();
  const validated = validateSignalCandidates(input.rawSignals, {
    evidence: input.evidence,
    companyId: input.company.id,
    operationId: input.operationId,
    scanId: input.scanId,
    context: input.context,
    id: input.id,
    createdAt,
    provider: input.provider,
    absorbRewordings: globalThis.process?.env?.SIGNAL_REWORDING_ABSORB?.trim().toLowerCase() !== "off",
  });
  let occurrencesAdded = 0;
  for (const link of validated.autoLinked) {
    occurrencesAdded += await store.addSignalOccurrences(link.signalId, link.refs, createdAt);
    await markProcessed(store, link.refs.map((ref) => ref.evidenceId), { type: "signal", id: link.signalId }, input.now());
  }
  if (validated.candidates.length) await store.insertSignalCandidates(validated.candidates);
  const completedAt = input.now().toISOString();
  const rejectedNote = validated.rejected.length
    ? ` ${validated.rejected.length} candidate${validated.rejected.length === 1 ? " was" : "s were"} dropped by validation.`
    : "";
  const rewordedCount = validated.autoLinked.filter((link) => link.reworded).length;
  const acceptedLinks = validated.autoLinked.filter((link) => !link.pending).length;
  const pendingLinks = validated.autoLinked.length - acceptedLinks;
  const linkedNote = (acceptedLinks
    ? ` ${acceptedLinks} matched an accepted signal and gained ${occurrencesAdded} occurrence${occurrencesAdded === 1 ? "" : "s"}${rewordedCount ? ` (${rewordedCount} only reworded it)` : ""}.`
    : "") + (pendingLinks ? ` ${pendingLinks} only reworded a signal already waiting for review and was folded into it.` : "");
  const queued = validated.candidates.length;
  await store.updateOperation(input.operationId, {
    state: queued ? "awaiting_review" : "succeeded",
    stage: queued ? "review" : "completed",
    completedUnits: 2,
    message: queued
      ? `${queued} signal${queued === 1 ? "" : "s"} await review.${linkedNote}${rejectedNote}`
      : `No new signals to review.${linkedNote}${rejectedNote}`,
    completedAt: queued ? null : completedAt,
    heartbeatAt: completedAt,
  });
  return {
    operationId: input.operationId,
    status: queued ? "awaiting_review" : "succeeded",
    candidateCount: queued,
    autoLinkedCount: validated.autoLinked.length,
    rewordedCount,
    occurrencesAdded,
    rejected: validated.rejected,
  };
}

// --- Standalone run -------------------------------------------------------------

export interface SignalEvidenceSource {
  /** Recent usable evidence with content, newest first. */
  /** onlyUnprocessed: pages no signal run has read yet (the unattended daily run reads nothing else). */
  listSignalEvidence(companyId: string, limit: number, options?: { onlyUnprocessed?: boolean }): Promise<ProfileScanEvidenceDocument[]>;
}

/** Signals-only extraction over a company's stored evidence (backfill and the "Find signals" button). */
export async function runSignalExtraction(
  companyId: string,
  dependencies: {
    store: SignalStore & SignalEvidenceSource;
    getCompany: (id: string) => Promise<CiCompany | null>;
    router?: AiReasoningRouter | null;
    resolveRouter?: () => AiReasoningRouter;
    evidence?: ProfileScanEvidenceDocument[];
    now?: () => Date;
    id?: () => string;
    initiator?: string;
    /** Read only pages no earlier run has read, so unchanged pages are never asked about twice. */
    onlyUnprocessed?: boolean;
  },
): Promise<SignalSettleResult> {
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const company = await dependencies.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  if (company.status === "archived") {
    throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
  }
  const store = dependencies.store;
  const operationId = await beginSignalOperation(store, { companyId, id, now, initiator: dependencies.initiator ?? "user" });
  const unresolved = async (code: string, reason: string): Promise<SignalSettleResult> => {
    await failSignalOperation(store, operationId, { code, reason, now });
    return { operationId, status: "unresolved", candidateCount: 0, autoLinkedCount: 0, rewordedCount: 0, occurrencesAdded: 0, rejected: [] };
  };
  try {
    // A long page is read in windows, so its end is read too; a window already read with the same text is skipped.
    const supplied = dependencies.evidence ?? await store.listSignalEvidence(companyId, 8, { onlyUnprocessed: dependencies.onlyUnprocessed });
    // A news, blog, press, changelog, help or forum root is a list: read its items, not the teasers as prose.
    const listings = store.listListingItems ? await store.listListingItems(supplied.map((item) => item.id)).catch(() => new Map()) : new Map();
    const products = listings.size && store.listProductNames ? await store.listProductNames({ id: company.id, name: company.name, productUrls: company.productUrls ?? [] }) : [];
    const fetched = supplied.map((item) => {
      const listing = listings.get(item.id);
      const mode = listing ? LISTING_READ_MODE[listing.pageType as PageType] : undefined;
      return (listing && mode && listingDocument(item, { mode, items: listing.items, products, now: now() })) || item;
    });
    const coverage = store.listSignalCoverage ? await store.listSignalCoverage(fetched.map((item) => item.id)) : null;
    const selection = selectWindows(fetched, coverage, now());
    const documents = selection.selected.map((window) => window.document);
    // A listing with nothing about the company's products has nothing to read: it is finished, not waiting.
    if (!documents.length) await markProcessed(store, selection.completedEvidenceIds, { type: "signal", id: operationId }, now());
    if (!documents.length) return await unresolved("NO_EVIDENCE", "This company has no stored evidence to extract signals from. Collect a source first.");
    let router: AiReasoningRouter | null | undefined = dependencies.router;
    if (router === undefined) {
      try {
        router = dependencies.resolveRouter?.() ?? null;
      } catch {
        router = null;
      }
    }
    if (!router) return await unresolved("SIGNAL_MODEL_UNAVAILABLE", "No eligible AI model is configured, so signals were not extracted. Stage priors still classify evidence.");

    const context = await loadSignalContext(store, companyId);
    const workflowId = `ci-signals-${operationId}`;
    // A line an earlier page of the company already carried (a footer, a notice) is not shown again:
    // the model words it differently each time and every wording would look like a new signal.
    const promptEvidence = await Promise.all(documents.map(async (item) => {
      const spans = buildCompanyProfileEvidenceSpans([item]);
      const earlier = boilerplateEnabled() && store.listEarlierPages ? await store.listEarlierPages(item.id).catch(() => []) : [];
      return { item, spans: withoutRepeatedLines(spans, pageLineKeys(earlier)) };
    }));
    const readable = promptEvidence.filter((entry) => entry.spans.length > 0);
    const result = !readable.length ? null : await router.execute<Record<string, unknown>, { signalCandidates: unknown[] }>({
      taskId: id(),
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      frameworkId: CI_PROFILE_SCAN_QUOTA_SCOPE,
      workflowId,
      workflowContext: { workflowId, stepName: "company-signals", stepNumber: 1, totalExpectedSteps: 1, workflowCostLimitUsd: 0.2 },
      taskKind: "extraction",
      input: {
        company: { name: company.name },
        ...signalPromptInput(context, now()),
        evidence: readable.map(({ item, spans }) => ({
          evidenceId: item.id,
          sourceUrl: item.canonicalUrl,
          permittedSourceUrls: item.sourceUrls ?? [item.canonicalUrl],
          title: item.title,
          spans: spans.map(({ evidenceSpanId, text, published }) => ({ evidenceSpanId, text, ...(published ? { published } : {}) })),
        })),
      },
      instructions: ["Extract signals from the supplied evidence for a product marketing team.", CI_SIGNAL_INSTRUCTIONS, "Provide concise rationale only, never chain-of-thought."].join(" "),
      outputFormat: "structured",
      outputSchema: ciSignalOutputSchema,
      qualityTier: "high",
      expectedOutputTokens: 4_000,
      latencyPreference: "background",
      dataSensitivity: "public",
      requiresJsonSchema: true,
      maxCostUsd: 0.15,
      maxLatencyMs: 180_000,
      retryPolicyOverride: {
        maxTotalAttempts: 3, maxAttemptsPerModel: 2, maxDistinctModels: 2, allowSameModelRetry: false,
        allowFallbackModel: true, allowQualityEscalation: false, allowRepairAttempt: true, preferFallbackOnTimeout: true,
        maxCumulativeLatencyMs: 180_000, maxAttemptLatencyMs: 60_000, minFallbackReserveMs: 60_000,
      },
      validation: {
        schema: ciSignalOutputSchema,
        requiredFields: ["signalCandidates"],
        requireNonEmpty: true,
        // Structural problems fail the attempt; individual invalid candidates are dropped and reported later.
        customValidator: (output) => {
          const items = (output as { signalCandidates?: unknown })?.signalCandidates;
          return Array.isArray(items) ? { passed: true } : { passed: false, message: "signalCandidates must be an array." };
        },
      },
      metadata: {
        company_id: companyId,
        operation_id: operationId,
        extraction_scope: "signal_candidates",
        instruction_version: CI_SIGNAL_INSTRUCTION_VERSION,
        schema_version: CI_SIGNAL_SCHEMA_VERSION,
        extraction_version: CI_SIGNAL_EXTRACTION_VERSION,
      },
    });
    if (result && result.status !== "completed" && result.status !== "completed_with_warnings") {
      return await unresolved(result.failureCode ?? "SIGNAL_EXTRACTION_UNRESOLVED", result.unresolvedReason ?? "No eligible AI model could complete the signal extraction.");
    }
    const settled = await settleSignalExtraction(store, {
      operationId,
      company,
      evidence: documents,
      context,
      rawSignals: result?.output?.signalCandidates ?? [],
      provider: { providerId: result?.selectedProviderId ?? null, modelId: result?.selectedModelId ?? null },
      now,
      id,
    });
    // Every page this run read is read, whatever it produced: repeats and rejections must not bring it back tomorrow.
    // A page is read once every window of it has been read; a long page that is only partly read stays unread for the next run.
    await store.markSignalCoverage?.(selection.selected.map((window) => ({ evidenceId: window.evidenceId, windowIndex: window.index, hash: window.hash })), operationId, now().toISOString());
    await markProcessed(store, selection.completedEvidenceIds, { type: "signal", id: operationId }, now());
    return { ...settled, correctionsUsed: correctionCount(context.corrections), windowsLeft: selection.pendingAfter };
  } catch (error) {
    if (error instanceof CiValidationError) {
      await failSignalOperation(store, operationId, { code: error.code, reason: error.message, now });
      throw error;
    }
    return await unresolved("SIGNAL_EXTRACTION_FAILED", "The signal extraction stopped before it finished. Retry it from the preserved evidence.");
  }
}

// --- Review ---------------------------------------------------------------------

const validRejectionReasons = new Set<string>(CI_REJECTION_REASONS.map(([slug]) => slug));

export interface SignalReviewDecision {
  candidate: StoredSignalCandidate;
  decision: "accept" | "edit" | "reject";
  statement: string;
  reasonCode: string | null;
  /** True when the reviewer confirmed "same as existing signal". */
  sameAs: string | null;
  /** The existing signal that takes this candidate's wording, when the reviewer chose "same signal, add the new detail". */
  enrichId: string | null;
}

/** Pure: checks the shared decision list against the set's proposed items. */
export function resolveSignalReview(candidates: StoredSignalCandidate[], rawDecisions: unknown): SignalReviewDecision[] {
  if (!Array.isArray(rawDecisions) || rawDecisions.length !== candidates.length) {
    throw new CiValidationError("Accept, edit, or reject every pending signal before applying.", "INCOMPLETE_SIGNAL_REVIEW");
  }
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const seen = new Set<string>();
  return rawDecisions.map((raw) => {
    const entry = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
    const itemId = typeof entry?.itemId === "string" ? entry.itemId : "";
    const candidate = byId.get(itemId);
    if (!entry || !candidate || seen.has(itemId)) {
      throw new CiValidationError("A signal decision referenced an unknown or duplicate signal.", "INVALID_SIGNAL_CANDIDATE");
    }
    seen.add(itemId);
    const decision = entry.decision;
    if (decision !== "accept" && decision !== "edit" && decision !== "reject") {
      throw new CiValidationError("Each signal must be accepted, edited, or rejected.", "INVALID_SIGNAL_REVIEW_DECISION");
    }
    if (decision === "reject") {
      if (typeof entry.reasonCode !== "string" || !validRejectionReasons.has(entry.reasonCode)) {
        throw new CiValidationError("A rejection reason is required (for example: factually wrong, irrelevant, insignificant).", "REJECTION_REASON_REQUIRED");
      }
      return { candidate, decision, statement: candidate.statement, reasonCode: entry.reasonCode, sameAs: null, enrichId: null };
    }
    const statement = decision === "edit"
      ? boundedText(entry.editedValue, "Signal statement", { required: true, max: 400 })
      : candidate.statement;
    // Merging is explicit: only a confirmed match of a model-proposed signal adds an occurrence.
    const sameAs = entry.matchDecision === "same" && candidate.matchesSignalId ? candidate.matchesSignalId : null;
    const enrichId = entry.matchDecision === "update" && candidate.matchesSignalId ? candidate.matchesSignalId : null;
    return { candidate, decision, statement, reasonCode: null, sameAs, enrichId };
  });
}

function signalPattern(candidate: StoredSignalCandidate, extra: Record<string, string | number | boolean | null> = {}) {
  const first = candidate.evidence[0];
  let host: string | null = null;
  let sourceClass: string | null = null;
  if (first) {
    try {
      host = new URL(first.sourceUrl).hostname;
      sourceClass = classifyDiscoverySource(first.sourceUrl).sourceClass;
    } catch {
      host = null;
    }
  }
  return {
    sourceClass,
    host,
    claimType: candidate.claimType,
    stage: candidate.stageAi ?? candidate.stagePrior,
    providerId: candidate.providerId,
    modelId: candidate.modelId,
    ...extra,
  };
}

/**
 * Applies the shared decision list: accepted and edited signals become real signals,
 * confirmed matches add occurrences to the existing signal, every decision writes a feedback
 * event with policy versions, and contributing evidence is marked processed.
 */
export async function reviewSignalCandidates(
  store: SignalStore,
  input: { companyId: string; setId: string; decisions: unknown; now: () => Date; id: () => string },
) {
  const candidates = await store.listProposedSignalsForSet(input.companyId, input.setId);
  if (!candidates.length) {
    throw new CiValidationError("This signal set is not awaiting review.", "SIGNAL_SET_NOT_REVIEWABLE", 409);
  }
  const resolved = resolveSignalReview(candidates, input.decisions);
  const reviewedAt = input.now().toISOString();
  const policyVersions = { signalExtraction: CI_SIGNAL_EXTRACTION_VERSION, signalSchema: CI_SIGNAL_SCHEMA_VERSION, signalInstruction: CI_SIGNAL_INSTRUCTION_VERSION };
  let accepted = 0;
  let merged = 0;
  let enriched = 0;
  let occurrencesAdded = 0;
  let rejected = 0;
  for (const item of resolved) {
    const candidate = item.candidate;
    if (item.decision === "reject") {
      await store.decideSignal({ id: candidate.id, state: "rejected", rejectionReason: item.reasonCode, reviewedAt });
      await recordDecision(store, {
        entityType: "signal",
        entityId: candidate.id,
        decision: "reject",
        reason: item.reasonCode,
        policyVersions,
        pattern: signalPattern(candidate),
      }, { id: input.id, now: input.now });
      rejected += 1;
      continue;
    }
    if (item.enrichId) {
      // The same signal with more detail: the existing signal takes the fuller wording, keeps its old wording as history,
      // gains this candidate's relations and evidence, and no second signal is created.
      await store.enrichSignal(item.enrichId, {
        statement: item.statement,
        normalizedStatement: normalizeSignalStatement(item.statement),
        relations: candidate.relations,
        reviewedAt,
      });
      occurrencesAdded += await store.addSignalOccurrences(item.enrichId, candidate.evidence, reviewedAt);
      await store.decideSignal({ id: candidate.id, state: "rejected", rejectionReason: "duplicate", mergedIntoId: item.enrichId, reviewedAt });
      await markProcessed(store, candidate.evidence.map((ref) => ref.evidenceId), { type: "signal", id: item.enrichId }, input.now());
      await recordDecision(store, {
        entityType: "signal",
        entityId: candidate.id,
        decision: "accept",
        reason: "enriched_existing",
        policyVersions,
        pattern: signalPattern(candidate, { merged: true, mergedInto: item.enrichId }),
      }, { id: input.id, now: input.now });
      enriched += 1;
      continue;
    }
    if (item.sameAs) {
      // Confirmed corroboration: the evidence becomes occurrences of the existing signal; no new signal.
      occurrencesAdded += await store.addSignalOccurrences(item.sameAs, candidate.evidence, reviewedAt);
      await store.decideSignal({ id: candidate.id, state: "rejected", rejectionReason: "duplicate", mergedIntoId: item.sameAs, reviewedAt });
      await markProcessed(store, candidate.evidence.map((ref) => ref.evidenceId), { type: "signal", id: item.sameAs }, input.now());
      await recordDecision(store, {
        entityType: "signal",
        entityId: candidate.id,
        decision: "accept",
        reason: "same_as_existing",
        policyVersions,
        pattern: signalPattern(candidate, { merged: true, mergedInto: item.sameAs }),
      }, { id: input.id, now: input.now });
      merged += 1;
      continue;
    }
    const edited = item.decision === "edit" && item.statement !== candidate.statement;
    await store.decideSignal({
      id: candidate.id,
      state: edited ? "edited" : "accepted",
      statement: item.statement,
      normalizedStatement: normalizeSignalStatement(item.statement),
      originalStatement: edited ? candidate.statement : undefined,
      reviewedAt,
    });
    await markProcessed(store, candidate.evidence.map((ref) => ref.evidenceId), { type: "signal", id: candidate.id }, input.now());
    await recordDecision(store, {
      entityType: "signal",
      entityId: candidate.id,
      decision: edited ? "edit" : "accept",
      policyVersions,
      pattern: signalPattern(candidate),
    }, { id: input.id, now: input.now });
    accepted += 1;
  }
  const remaining = await store.countProposedSignals(input.setId);
  if (remaining === 0) {
    const completedAt = input.now().toISOString();
    await store.updateOperation(input.setId, {
      state: "succeeded",
      stage: "completed",
      message: `Signals reviewed: ${accepted} accepted, ${merged + enriched} merged into existing signals${enriched ? ` (${enriched} with new detail)` : ""}, ${rejected} rejected.`,
      completedAt,
      heartbeatAt: completedAt,
    });
  }
  return { accepted, merged, enriched, rejected, occurrencesAdded };
}

export type { CiReviewDecisionList, CiSignalCandidate, CiCompanySuggestionEvidence };


// --- Clean run -------------------------------------------------------------------

/** Rejection reason for candidates closed by a queue reset. It is not a judgement, so it never teaches the model. */
export const QUEUE_RESET_REASON = "queue_reset";

/**
 * Closes every candidate still waiting for review in a company, with no accept or reject learning, and
 * finishes the review sets they belonged to. Stored evidence and accepted signals are untouched.
 */
export async function clearSignalQueue(
  store: SignalStore & { closeProposedSignals(companyId: string, input: { reason: string; reviewedAt: string }): Promise<{ signals: number; operationIds: string[] }> },
  companyId: string,
  now: () => Date,
) {
  const reviewedAt = now().toISOString();
  const closed = await store.closeProposedSignals(companyId, { reason: QUEUE_RESET_REASON, reviewedAt });
  for (const operationId of closed.operationIds) {
    await store.updateOperation(operationId, {
      state: "succeeded",
      stage: "queue_reset",
      message: "Cleared in a clean run. The evidence was read again and only material changes were queued.",
      completedAt: reviewedAt,
      heartbeatAt: reviewedAt,
    });
  }
  return { cleared: closed.signals, sets: closed.operationIds.length };
}

export interface FoldedSignal {
  statement: string;
  /** The signal it was folded into, and whether that one is accepted or still waiting. */
  into: string;
  target: "accepted" | "waiting";
}

/**
 * The no-AI half of a clean run: every waiting candidate that only rewords an accepted signal, or a better
 * candidate already waiting, adds its evidence to that signal and is closed as a duplicate. Candidates that
 * add a number, date, name or geography stay for a person. Nothing is learned from these closures.
 */
export async function foldSignalQueue(
  store: SignalStore & { listProposedSignalsForCompany(companyId: string): Promise<StoredSignalCandidate[]> },
  companyId: string,
  now: () => Date,
) {
  const reviewedAt = now().toISOString();
  const [accepted, waiting] = await Promise.all([store.listAcceptedSignalsForMatching(companyId), store.listProposedSignalsForCompany(companyId)]);
  const ordered = [...waiting].sort((a, b) => b.confidence - a.confidence || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const kept: StoredSignalCandidate[] = [];
  const folded: FoldedSignal[] = [];
  const touchedSets = new Set<string>();
  const expired: string[] = [];
  for (const candidate of ordered) {
    const relations = candidate.relations.map((relation) => ({ relationType: relation.relationType, value: relation.value }));
    // Older than the history cutoff: closed without a judgement, so it teaches the model nothing.
    if (outsideHistory({ statement: candidate.statement, timePhrases: candidate.relations.filter((relation) => relation.relationType === "time_context").map((relation) => relation.value), now: now() })) {
      await store.decideSignal({ id: candidate.id, state: "rejected", rejectionReason: QUEUE_RESET_REASON, reviewedAt });
      expired.push(candidate.statement);
      touchedSets.add(candidate.operationId);
      continue;
    }
    const asSummary = (signal: { id: string; statement: string }): AcceptedSignalSummary => ({ id: signal.id, statement: signal.statement, normalizedStatement: normalizeSignalStatement(signal.statement) });
    const accepts = closestAccepted(accepted, candidate.statement);
    const sibling = accepts ? undefined : closestAccepted(kept.map(asSummary), candidate.statement);
    const target = accepts ?? sibling;
    if (!target || addedDetail(target.statement, candidate.statement, relations).length > 0) {
      kept.push(candidate);
      continue;
    }
    await store.addSignalOccurrences(target.id, candidate.evidence, reviewedAt);
    await store.decideSignal({ id: candidate.id, state: "rejected", rejectionReason: "duplicate", mergedIntoId: target.id, reviewedAt });
    folded.push({ statement: candidate.statement, into: target.statement, target: accepts ? "accepted" : "waiting" });
    touchedSets.add(candidate.operationId);
  }
  for (const operationId of touchedSets) {
    const remaining = await store.countProposedSignals(operationId);
    await store.updateOperation(operationId, remaining === 0
      ? { state: "succeeded", stage: "completed", message: "Every candidate was a rewording of a signal you already have or older than the history window, so each was closed.", completedAt: reviewedAt, heartbeatAt: reviewedAt }
      : { message: `${remaining} signal${remaining === 1 ? "" : "s"} await review. Rewordings of signals you already have were folded in.`, heartbeatAt: reviewedAt });
  }
  return { folded, expired: expired.length, remaining: kept.length };
}
