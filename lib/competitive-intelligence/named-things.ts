import type { AiReasoningRouter } from "../ai-routing/router";
import { CI_PROFILE_SCAN_QUOTA_SCOPE } from "../ai-routing/quota-advisor";
import { normalizeEvidenceText } from "./content";
import { buildCompanyProfileEvidenceSpans } from "./profile-scan";
import { beginSignalOperation, failSignalOperation, type SignalInsert, type SignalStore } from "./signal-extraction";
import { normalizeSignalStatement } from "./signals-vocabulary";
import { CI_MODULE_ID, type CiCompany } from "./types";

/**
 * Named things: the products, modules, projects and programmes a company calls by name.
 *
 * Reading a page for names is the only AI step. It cites a verbatim excerpt that the application
 * checks against the page, so a name that is not in the text is dropped. "No longer appears" is
 * decided without AI: a name seen before that no current page of the company's website contains.
 * A rename cannot be told from a removal by text alone, so the signal says what was and was not
 * found and leaves the call to the reviewer.
 */

export const CI_NAMED_THING_KINDS = ["product", "module", "project", "programme", "offering", "other"] as const;
export type CiNamedThingKind = (typeof CI_NAMED_THING_KINDS)[number];
export type CiNamedThingState = "tracked" | "flagged" | "dismissed";

export const CI_NAMED_THING_LIMITS = {
  /** Pages sent to the model per call. */
  batch: 5,
  /** Characters of one page the model reads. */
  charsPerPage: 12_000,
  maxPerPage: 40,
  maxName: 120,
  /** Current website pages that must have been read before an absence means anything. */
  minSitePages: 8,
} as const;

export const CI_NAMED_THING_INSTRUCTION_VERSION = "1.0.0";

export interface NamedThingDocument {
  id: string;
  title: string;
  /** null for uploaded files and emails. */
  url: string | null;
  mediaType: string;
  retrievedAt: string;
  content: string;
}

export interface NamedThingFinding {
  evidenceId: string;
  name: string;
  kind: CiNamedThingKind;
  excerpt: string;
}

export interface NamedThingMention {
  evidenceId: string;
  title: string;
  url: string | null;
  mediaType: string;
  retrievedAt: string;
  excerpt: string;
}

export interface NamedThing {
  id: string;
  companyId: string;
  name: string;
  normalizedName: string;
  kind: CiNamedThingKind;
  state: CiNamedThingState;
  firstSeenAt: string;
  lastSeenAt: string;
  mentions: NamedThingMention[];
}

export interface SitePage {
  id: string;
  url: string;
  title: string;
  text: string;
}

export interface NamedThingStore {
  listUnreadEvidence(companyId: string, limit: number): Promise<NamedThingDocument[]>;
  countUnreadEvidence(companyId: string): Promise<number>;
  recordReads(companyId: string, evidenceIds: string[], findings: NamedThingFinding[], now: string, id: () => string): Promise<{ things: number }>;
  listThings(companyId: string): Promise<NamedThing[]>;
  /** The newest stored version of each page on the company's website. */
  listSitePages(companyId: string): Promise<SitePage[]>;
  getEvidenceContent(evidenceId: string): Promise<string | null>;
  markSeen(thingIds: string[], now: string): Promise<void>;
  markFlagged(thingId: string, signalId: string, now: string): Promise<void>;
}

// --- Matching ------------------------------------------------------------------------

export function normalizeThingName(name: string) {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[™®©]/g, "")
    .replace(/[“”„"'‘’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * True when the text contains the name as whole words. Spaces, hyphens and underscores between its
 * words are interchangeable and optional, so "Digital One", "digital-one" and "DigitalOne" match.
 */
export function mentionsName(text: string, name: string) {
  const tokens = normalizeThingName(name).split(" ").filter(Boolean);
  if (!tokens.length) return false;
  const body = tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\-_\\u2010-\\u2015]*");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "iu").test(text.normalize("NFKC"));
}

// --- Reading names ---------------------------------------------------------------------

export const ciNamedThingsOutputSchema = {
  type: "object",
  required: ["things"],
  additionalProperties: false,
  properties: {
    things: {
      type: "array",
      maxItems: CI_NAMED_THING_LIMITS.maxPerPage * CI_NAMED_THING_LIMITS.batch,
      items: {
        type: "object",
        required: ["evidenceId", "name", "kind", "excerpt"],
        additionalProperties: false,
        properties: {
          evidenceId: { type: "string", minLength: 1, maxLength: 100 },
          name: { type: "string", minLength: 2, maxLength: CI_NAMED_THING_LIMITS.maxName },
          kind: { type: "string", enum: [...CI_NAMED_THING_KINDS] },
          excerpt: { type: "string", minLength: 2, maxLength: 300 },
        },
      },
    },
  },
} as const;

export const CI_NAMED_THING_INSTRUCTIONS = [
  "List the proper names this company itself gives to its own products, modules, features, projects, programmes, initiatives or offerings, as they appear in the supplied pages.",
  "Include a name when the page presents it as something the company makes, runs or plans, including items on a roadmap, an agenda or a product list, even when the page says nothing more about it.",
  "Do not include: the company's own name or its former name, generic words (for example reporting, analytics, support), names of customers, partners, competitors, regulators, laws or standards, people, events, or document titles.",
  "kind: product, module (a part of a product), project, programme, offering (a service or package), or other.",
  "excerpt is the shortest verbatim run of text from that page that contains the name, copied exactly.",
  "Return each name once per page. Return an empty things array when a page names nothing.",
].join(" ");

export interface NamedThingRejection { evidenceId: string | null; name: string; reason: string }

/** Keeps findings whose excerpt really is on the page and really contains the name. */
export function validateNamedThings(
  raw: unknown,
  documents: Array<Pick<NamedThingDocument, "id" | "content">>,
  company: { name: string },
): { findings: NamedThingFinding[]; rejected: NamedThingRejection[] } {
  const findings: NamedThingFinding[] = [];
  const rejected: NamedThingRejection[] = [];
  if (!Array.isArray(raw)) return { findings, rejected };
  const byId = new Map(documents.map((document) => [document.id, normalizeEvidenceText(document.content).toLowerCase().replace(/\s+/g, " ")]));
  const perPage = new Map<string, number>();
  const seen = new Set<string>();
  const companyKey = normalizeThingName(company.name);
  for (const item of raw) {
    const record = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const evidenceId = typeof record.evidenceId === "string" ? record.evidenceId : "";
    const name = typeof record.name === "string" ? record.name.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
    const excerpt = typeof record.excerpt === "string" ? record.excerpt.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
    const kind = CI_NAMED_THING_KINDS.find((candidate) => candidate === record.kind) ?? "other";
    const reject = (reason: string) => rejected.push({ evidenceId: evidenceId || null, name, reason });
    const page = byId.get(evidenceId);
    const key = normalizeThingName(name);
    if (page === undefined) { reject("unknown_evidence"); continue; }
    if (name.length < 2 || name.length > CI_NAMED_THING_LIMITS.maxName || !key) { reject("bad_name"); continue; }
    // A name needs a capital letter or a digit: "reporting" is a word, "Digital One" is a name.
    if (!/[\p{Lu}\p{N}]/u.test(name)) { reject("generic_word"); continue; }
    if (key === companyKey) { reject("company_name"); continue; }
    if (!excerpt || !page.includes(excerpt.toLowerCase())) { reject("excerpt_not_on_page"); continue; }
    if (!mentionsName(excerpt, name)) { reject("name_not_in_excerpt"); continue; }
    const dedupe = `${evidenceId}|${key}`;
    if (seen.has(dedupe)) continue;
    const count = perPage.get(evidenceId) ?? 0;
    if (count >= CI_NAMED_THING_LIMITS.maxPerPage) { reject("page_limit"); continue; }
    seen.add(dedupe);
    perPage.set(evidenceId, count + 1);
    findings.push({ evidenceId, name, kind, excerpt: excerpt.slice(0, 300) });
  }
  return { findings, rejected };
}

export interface ReadNamesResult {
  read: number;
  names: number;
  remaining: number;
  rejected: number;
  status: "read" | "nothing_to_read" | "model_unavailable" | "unresolved";
  message?: string;
}

/** Reads one batch of stored evidence that has not been read for names. Call again while `remaining` is above zero. */
export async function readNamedThings(
  store: NamedThingStore,
  dependencies: {
    company: Pick<CiCompany, "id" | "name">;
    router?: AiReasoningRouter | null;
    resolveRouter?: () => AiReasoningRouter;
    now?: () => Date;
    id?: () => string;
  },
): Promise<ReadNamesResult> {
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const documents = await store.listUnreadEvidence(dependencies.company.id, CI_NAMED_THING_LIMITS.batch);
  if (!documents.length) return { read: 0, names: 0, remaining: 0, rejected: 0, status: "nothing_to_read" };
  let router = dependencies.router;
  if (router === undefined) {
    try { router = dependencies.resolveRouter?.() ?? null; } catch { router = null; }
  }
  const remaining = async () => Math.max(0, (await store.countUnreadEvidence(dependencies.company.id)));
  if (!router) return { read: 0, names: 0, remaining: await remaining(), rejected: 0, status: "model_unavailable", message: "No eligible AI model is configured." };

  const bounded = documents.map((document) => ({ ...document, content: document.content.slice(0, CI_NAMED_THING_LIMITS.charsPerPage) }));
  const workflowId = `ci-named-things-${id()}`;
  const result = await router.execute<Record<string, unknown>, { things: unknown[] }>({
    taskId: id(),
    projectId: "pmm-os",
    moduleId: CI_MODULE_ID,
    frameworkId: CI_PROFILE_SCAN_QUOTA_SCOPE,
    workflowId,
    workflowContext: { workflowId, stepName: "company-named-things", stepNumber: 1, totalExpectedSteps: 1, workflowCostLimitUsd: 0.1 },
    taskKind: "extraction",
    input: {
      company: { name: dependencies.company.name },
      pages: bounded.map((document) => ({ evidenceId: document.id, title: document.title, text: document.content })),
    },
    instructions: ["Read the supplied pages for a product marketing team.", CI_NAMED_THING_INSTRUCTIONS, "Provide no explanation, only the structured result."].join(" "),
    outputFormat: "structured",
    outputSchema: ciNamedThingsOutputSchema,
    qualityTier: "standard",
    expectedOutputTokens: 2_500,
    latencyPreference: "background",
    dataSensitivity: "public",
    requiresJsonSchema: true,
    maxCostUsd: 0.08,
    maxLatencyMs: 120_000,
    retryPolicyOverride: {
      maxTotalAttempts: 3, maxAttemptsPerModel: 2, maxDistinctModels: 2, allowSameModelRetry: false,
      allowFallbackModel: true, allowQualityEscalation: false, allowRepairAttempt: true, preferFallbackOnTimeout: true,
      maxCumulativeLatencyMs: 120_000, maxAttemptLatencyMs: 45_000, minFallbackReserveMs: 45_000,
    },
    validation: {
      schema: ciNamedThingsOutputSchema,
      requiredFields: ["things"],
      requireNonEmpty: false,
      customValidator: (output) => Array.isArray((output as { things?: unknown })?.things) ? { passed: true } : { passed: false, message: "things must be an array." },
    },
    metadata: {
      company_id: dependencies.company.id,
      extraction_scope: "named_things",
      instruction_version: CI_NAMED_THING_INSTRUCTION_VERSION,
    },
  });
  if (result.status !== "completed" && result.status !== "completed_with_warnings") {
    return { read: 0, names: 0, remaining: await remaining(), rejected: 0, status: "unresolved", message: result.unresolvedReason ?? "No eligible AI model could read the pages." };
  }
  const { findings, rejected } = validateNamedThings(result.output?.things ?? [], bounded, dependencies.company);
  await store.recordReads(dependencies.company.id, documents.map((document) => document.id), findings, now().toISOString(), id);
  return { read: documents.length, names: findings.length, remaining: await remaining(), rejected: rejected.length, status: "read" };
}

// --- No longer appears ------------------------------------------------------------------

export interface GoneThing {
  thing: NamedThing;
  /** The mention that tells the most: a page of the website if there was one, else the newest. */
  mention: NamedThingMention;
  /** The name was on the website once and the newest stored version of that page dropped it. */
  fromWebsite: boolean;
}

export interface GoneDecision {
  /** Names seen on a current page again; a flagged one goes back to tracked. */
  seenAgain: NamedThing[];
  gone: GoneThing[];
  sitePages: number;
  /** Why nothing was decided, when it was not. */
  skipped: "too_few_pages" | null;
}

const isWebsiteMention = (mention: NamedThingMention) => Boolean(mention.url) && mention.mediaType.toLowerCase().startsWith("text/html");

/** Pure: which tracked names no current website page contains. */
export function decideGone(things: NamedThing[], sitePages: SitePage[]): GoneDecision {
  if (sitePages.length < CI_NAMED_THING_LIMITS.minSitePages) return { seenAgain: [], gone: [], sitePages: sitePages.length, skipped: "too_few_pages" };
  const seenAgain: NamedThing[] = [];
  const gone: GoneThing[] = [];
  for (const thing of things) {
    if (thing.state === "dismissed") continue;
    if (sitePages.some((page) => mentionsName(page.text, thing.name) || mentionsName(page.title, thing.name))) {
      seenAgain.push(thing);
      continue;
    }
    if (thing.state === "flagged" || !thing.mentions.length) continue;
    const web = thing.mentions.filter(isWebsiteMention).sort((a, b) => b.retrievedAt.localeCompare(a.retrievedAt))[0];
    const mention = web ?? [...thing.mentions].sort((a, b) => b.retrievedAt.localeCompare(a.retrievedAt))[0];
    gone.push({ thing, mention, fromWebsite: Boolean(web) });
  }
  return { seenAgain, gone, sitePages: sitePages.length, skipped: null };
}

const day = (iso: string) => iso.slice(0, 10);
const quote = (value: string) => `“${value.replace(/\s+/g, " ").trim()}”`;
const clip = (value: string, length: number) => (value.length > length ? `${value.slice(0, length - 1).trimEnd()}…` : value);

export function goneStatement(companyName: string, item: GoneThing) {
  const title = quote(clip(item.mention.title || "an uploaded file", 90));
  const name = quote(item.thing.name);
  return clip(item.fromWebsite
    ? `${companyName} no longer mentions ${name} on its website; it was last seen on ${title} (${day(item.mention.retrievedAt)}).`
    : `${companyName} mentions ${name} in ${title} (${day(item.mention.retrievedAt)}), but no page on its website does.`, 400);
}

/** The span of the mention's evidence that contains the name, resolved the way signal extraction resolves spans. */
export function mentionSpan(evidenceId: string, content: string, name: string, fallbackExcerpt: string) {
  const spans = buildCompanyProfileEvidenceSpans([{ id: evidenceId, canonicalUrl: `evidence:${evidenceId}`, title: "", normalizedContent: content }]);
  const span = spans.find((candidate) => mentionsName(candidate.text, name));
  return span ? { spanId: span.evidenceSpanId, excerpt: span.text } : { spanId: `${evidenceId}:span-001`, excerpt: fallbackExcerpt };
}

export interface QueueGoneResult {
  status: "queued" | "nothing_new" | "too_few_pages";
  queued: number;
  seenAgain: number;
  sitePages: number;
  operationId: string | null;
}

/** Queues one signal candidate per name that disappeared, in one review set. */
export async function queueGoneSignals(
  store: NamedThingStore,
  signals: Pick<SignalStore, "createOperation" | "updateOperation" | "insertSignalCandidates">,
  dependencies: { company: Pick<CiCompany, "id" | "name">; now?: () => Date; id?: () => string },
): Promise<QueueGoneResult> {
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const [things, pages] = await Promise.all([store.listThings(dependencies.company.id), store.listSitePages(dependencies.company.id)]);
  const decision = decideGone(things, pages);
  if (decision.skipped) return { status: "too_few_pages", queued: 0, seenAgain: 0, sitePages: decision.sitePages, operationId: null };
  const stamp = now().toISOString();
  if (decision.seenAgain.length) await store.markSeen(decision.seenAgain.map((thing) => thing.id), stamp);
  if (!decision.gone.length) return { status: "nothing_new", queued: 0, seenAgain: decision.seenAgain.length, sitePages: decision.sitePages, operationId: null };

  const operationId = await beginSignalOperation(signals, { companyId: dependencies.company.id, id, now, initiator: "named_things", message: "Checking which names no longer appear on the website." });
  try {
    const rows: SignalInsert[] = [];
    const flagged: Array<[string, string]> = [];
    for (const item of decision.gone) {
      const content = await store.getEvidenceContent(item.mention.evidenceId);
      if (content === null) continue;
      const span = mentionSpan(item.mention.evidenceId, content, item.thing.name, item.mention.excerpt);
      const statement = goneStatement(dependencies.company.name, item);
      rows.push({
        id: id(),
        companyId: dependencies.company.id,
        statement,
        normalizedStatement: normalizeSignalStatement(statement),
        claimType: 1,
        confidence: item.fromWebsite ? 80 : 65,
        rationale: clip(`${decision.sitePages} current website pages were checked and none contains ${quote(item.thing.name)}. Text alone cannot tell a removal from a rename: check whether it now goes by another name.`, 500),
        stagePrior: null,
        stageAi: null,
        operationId,
        scanId: null,
        matchesSignalId: null,
        providerId: null,
        modelId: null,
        createdAt: stamp,
        evidence: [{
          evidenceId: item.mention.evidenceId,
          spanId: span.spanId,
          excerpt: span.excerpt,
          claim: null,
          sourceUrl: item.mention.url ?? `evidence:${item.mention.evidenceId}`,
        }],
        relations: [{ relationType: "time_context", value: day(item.mention.retrievedAt), refId: null }],
      });
      flagged.push([item.thing.id, rows[rows.length - 1].id]);
    }
    if (rows.length) await signals.insertSignalCandidates(rows);
    for (const [thingId, signalId] of flagged) await store.markFlagged(thingId, signalId, stamp);
    const completedAt = now().toISOString();
    await signals.updateOperation(operationId, {
      state: rows.length ? "awaiting_review" : "succeeded",
      stage: rows.length ? "review" : "completed",
      completedUnits: 2,
      message: rows.length ? `${rows.length} name${rows.length === 1 ? "" : "s"} no longer appear on the website and await review.` : "No names to review.",
      completedAt: rows.length ? null : completedAt,
      heartbeatAt: completedAt,
    });
    return { status: rows.length ? "queued" : "nothing_new", queued: rows.length, seenAgain: decision.seenAgain.length, sitePages: decision.sitePages, operationId };
  } catch (error) {
    await failSignalOperation(signals, operationId, { code: "NAMED_THINGS_FAILED", reason: "Checking for names that disappeared stopped before it finished. Run it again.", now });
    throw error;
  }
}
