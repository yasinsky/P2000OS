import { normalizeEvidenceText } from "./content";
import type { CiSourceGrade } from "./grades";
import {
  declareReadiness,
  minAcceptedEvents,
  minAcceptedSignals,
  minClaimType,
  minSourceClassEvidence,
  type CiClaimType,
  type ReadinessDeclaration,
  type ReadinessEvidence,
  type ReadinessInput,
} from "./readiness";
import { REGISTER_STATE_LABELS, registerNeedsAttention, type SourceRegisterRow } from "./source-register";
import type { CiOrganisationCategory, CiSourceClass, CiTaxonomySlug } from "./types";

/**
 * Company dossier composition (company dossier PRD, plan 5.A).
 *
 * Deterministic first: every section declares its readiness requirements with
 * readiness.ts and an audience; a section that does not pass renders as an explicit
 * gap list, never as thin prose. Every claim line carries citation keys that resolve
 * to stored records (knowledge items, signals, events, insights, evidence, sources).
 * Optional AI prose is added per ready section afterwards and only survives as
 * sentence groups that cite those keys (validateProseGroups).
 */

export const CI_DOSSIER_COMPOSITION_VERSION = "1.0.0";
export const CI_DOSSIER_PROSE_SCHEMA_VERSION = "ci_dossier_prose_v1";
export const CI_DOSSIER_PROSE_INSTRUCTION_VERSION = "1.0.0";

/** D2: 12 months for base knowledge, 90 days for "what is changing". */
export const DOSSIER_BASE_WINDOW_DAYS = 365;
export const DOSSIER_CHANGE_WINDOW_DAYS = 90;

export const DOSSIER_AUDIENCES = ["product", "sales", "am_cs", "support", "marketing"] as const;
export type DossierAudience = (typeof DOSSIER_AUDIENCES)[number];
export const DOSSIER_AUDIENCE_LABELS: Record<DossierAudience, string> = {
  product: "Product",
  sales: "Sales",
  am_cs: "AM/CS",
  support: "Support",
  marketing: "Marketing",
};

export type DossierSectionKey =
  | "snapshot"
  | "promise"
  | "product"
  | "how_it_works"
  | "market_presence"
  | "what_is_changing"
  | "source_register"
  | "open_gaps";

export type DossierCitationKind = "profile" | "knowledge" | "signal" | "event" | "insight" | "evidence" | "source" | "candidate";

// --- Inputs ------------------------------------------------------------------

export interface DossierEvidenceRef {
  evidenceId: string;
  excerpt: string;
}

export interface DossierEvidenceRow {
  id: string;
  title: string;
  url: string | null;
  publishedAt: string | null;
  retrievedAt: string;
  normalizedHash: string;
  isOfficialSource: boolean;
  sourceId: string | null;
  sourceClass: CiSourceClass;
  grade: CiSourceGrade;
  /** An exact substring of the stored normalized text, used when the evidence itself is cited. */
  excerpt: string;
}

export interface DossierKnowledgeRow {
  id: string;
  topic: CiTaxonomySlug;
  statement: string;
  confidence: number;
  sources: Array<DossierEvidenceRef & { sourceUrl: string }>;
}

export interface DossierSignalRow {
  id: string;
  statement: string;
  claimType: CiClaimType;
  confidence: number | null;
  /** Filed by AI and not yet confirmed: the label must travel with the text. */
  unreviewed?: boolean;
  evidence: DossierEvidenceRef[];
}

export interface DossierEventRow {
  id: string;
  eventDate: string;
  datePrecision: "day" | "month";
  eventType: string;
  description: string;
  evidence: DossierEvidenceRef[];
}

export interface DossierInsightRow {
  id: string;
  title: string;
  summary: string;
  finalScore: number;
  version: number;
  generatedAt: string;
  evidence: DossierEvidenceRef[];
}

export interface DossierCompany {
  id: string;
  name: string;
  category: CiOrganisationCategory;
  status: "active" | "archived";
  websiteUrl: string | null;
  organisationType: string | null;
  notes: string | null;
  legalEntities: string[];
  productUrls: string[];
  socialUrls: string[];
  isSelf: boolean;
}

/** A table another work package owns (ci_signals, ci_events) may not exist yet. */
export interface OptionalRows<T> {
  /** Accepted events left out because they cite no stored evidence; the section says so instead of staying silent. */
  uncited?: { id: string; eventDate: string; description: string }[];
  available: boolean;
  reason: string | null;
  rows: T[];
}

export interface DossierInputs {
  company: DossierCompany;
  knowledge: DossierKnowledgeRow[];
  evidence: DossierEvidenceRow[];
  insights: DossierInsightRow[];
  signals: OptionalRows<DossierSignalRow>;
  events: OptionalRows<DossierEventRow>;
  register: SourceRegisterRow[];
}

// --- Output ------------------------------------------------------------------

export interface DossierItem {
  /** Citation keys ("knowledge:<id>", "evidence:<id>", …); a claim line always has at least one. */
  refs: string[];
  text: string;
  label?: string;
  date?: string | null;
  href?: string | null;
}

export interface DossierProseGroup {
  text: string;
  citations: string[];
}

export interface DossierCitation {
  key: string;
  kind: DossierCitationKind;
  id: string;
  label: string;
  href: string | null;
  evidence: DossierEvidenceRef[];
}

export interface ComposedDossierSection {
  key: DossierSectionKey;
  title: string;
  position: number;
  question: string | null;
  audience: DossierAudience[];
  windowDays: number;
  readiness: "ready" | "insufficient";
  gaps: string[];
  counts: Record<string, number>;
  newestEvidenceAt: string | null;
  stale: boolean;
  proseMode: "deterministic" | "ai" | "unresolved";
  note: string | null;
  items: DossierItem[];
  prose: DossierProseGroup[];
}

export interface DossierMaterial {
  profile: string;
  knowledge: string[];
  signals: string[];
  events: string[];
  insights: string[];
  evidence: string[];
  register: string[];
  signalsAvailable: boolean;
  eventsAvailable: boolean;
}

export interface ComposedDossier {
  sections: ComposedDossierSection[];
  citations: Record<string, DossierCitation>;
  material: DossierMaterial;
}

// --- Section declarations ----------------------------------------------------

interface Selection {
  items: DossierItem[];
  readiness: ReadinessInput;
  note?: string | null;
  extraGaps?: string[];
}

export interface DossierSectionDeclaration {
  key: DossierSectionKey;
  title: string;
  position: number;
  /** The framework guiding question the section answers; unanswered questions become open gaps. */
  question: string | null;
  audience: DossierAudience[];
  windowDays: number;
  /** Tables from other work packages the section reads; unavailable tables become gap entries. */
  needs: Array<"signals" | "events">;
  /** True for AI prose eligibility (register and gap lists stay deterministic lists). */
  prose: boolean;
  readiness: ReadinessDeclaration;
}

const PRESENCE_TOPICS: ReadonlySet<string> = new Set(["leadership", "thought-leadership", "partnership", "acquisition", "funding"]);

/** Plan 5.A step 1, in order. Requirements come from readiness.ts. */
export const DOSSIER_SECTIONS: readonly DossierSectionDeclaration[] = [
  {
    key: "snapshot",
    title: "Company snapshot",
    position: 1,
    question: "Who is this company?",
    audience: ["product", "sales", "am_cs", "support", "marketing"],
    windowDays: DOSSIER_BASE_WINDOW_DAYS,
    needs: [],
    prose: true,
    readiness: declareReadiness({ name: "dossier-snapshot", requirements: [] }),
  },
  {
    key: "promise",
    title: "What they promise",
    position: 2,
    question: "What do they promise, how, and to whom?",
    audience: ["marketing", "sales"],
    windowDays: DOSSIER_BASE_WINDOW_DAYS,
    needs: ["signals"],
    prose: true,
    readiness: declareReadiness({
      name: "dossier-promise",
      requirements: [minClaimType(2, 3, {
        key: "selfDescriptionSignals",
        message: (count) => `At least 3 accepted claim-type 2 (self-description) signals are required; ${count} ${count === 1 ? "is" : "are"} available.`,
      })],
    }),
  },
  {
    key: "product",
    title: "Product & capabilities",
    position: 3,
    question: "What are the key capabilities they talk about?",
    audience: ["product", "sales"],
    windowDays: DOSSIER_BASE_WINDOW_DAYS,
    needs: ["signals"],
    prose: true,
    readiness: declareReadiness({
      name: "dossier-product",
      requirements: [minAcceptedSignals(3, {
        key: "productItems",
        message: (count) => `At least 3 accepted product items (knowledge on the Product topic or claim-type 1 signals) are required; ${count} ${count === 1 ? "is" : "are"} available.`,
      })],
    }),
  },
  {
    key: "how_it_works",
    title: "How the product works",
    position: 4,
    question: "How does the product actually work?",
    audience: ["support", "am_cs", "sales"],
    windowDays: DOSSIER_BASE_WINDOW_DAYS,
    needs: [],
    prose: true,
    readiness: declareReadiness({
      name: "dossier-how-it-works",
      requirements: [minSourceClassEvidence(["product_documentation", "support_site"], 2, {
        key: "mechanismEvidence",
        message: (count) => `At least 2 distinct evidence records from product documentation or a support site, graded B or C with claim type 1 or 3, are required; ${count} ${count === 1 ? "is" : "are"} available.`,
      })],
    }),
  },
  {
    key: "market_presence",
    title: "Market presence",
    position: 5,
    question: "Who speaks for them, where, and about what?",
    audience: ["marketing"],
    windowDays: DOSSIER_BASE_WINDOW_DAYS,
    needs: ["events"],
    prose: true,
    readiness: declareReadiness({
      name: "dossier-market-presence",
      requirements: [minAcceptedEvents(1, {
        key: "presenceItems",
        message: (count) => `At least one accepted event appearance or accepted company-move knowledge item (leadership, thought leadership, partnership, acquisition, funding) is required; ${count} ${count === 1 ? "is" : "are"} available.`,
      })],
    }),
  },
  {
    key: "what_is_changing",
    title: "What is changing now",
    position: 6,
    question: "What have they delivered or changed recently?",
    audience: ["product", "sales", "am_cs", "support", "marketing"],
    windowDays: DOSSIER_CHANGE_WINDOW_DAYS,
    needs: ["events"],
    prose: true,
    readiness: declareReadiness({
      name: "dossier-what-is-changing",
      requirements: [minAcceptedEvents(1, {
        key: "recentChanges",
        message: (count) => `At least one accepted event or ranked insight from the last ${DOSSIER_CHANGE_WINDOW_DAYS} days is required; ${count} ${count === 1 ? "is" : "are"} available.`,
      })],
    }),
  },
  {
    key: "source_register",
    title: "Source register",
    position: 7,
    question: null,
    audience: ["marketing", "product"],
    windowDays: DOSSIER_BASE_WINDOW_DAYS,
    needs: [],
    prose: false,
    readiness: declareReadiness({ name: "dossier-source-register", requirements: [] }),
  },
  {
    key: "open_gaps",
    title: "Open gaps",
    position: 8,
    question: null,
    audience: ["marketing"],
    windowDays: DOSSIER_BASE_WINDOW_DAYS,
    needs: [],
    prose: false,
    readiness: declareReadiness({ name: "dossier-open-gaps", requirements: [] }),
  },
];

export function dossierSection(key: DossierSectionKey) {
  return DOSSIER_SECTIONS.find((section) => section.key === key)!;
}

// --- Helpers -----------------------------------------------------------------

const evidenceKey = (id: string) => `evidence:${id}`;
const evidenceHref = (id: string) => `/competitive-intelligence/evidence/${id}`;

function evidenceRefs(refs: DossierEvidenceRef[]) {
  return [...new Set(refs.map((ref) => evidenceKey(ref.evidenceId)))];
}

function evidenceDate(row: DossierEvidenceRow) {
  return row.publishedAt ?? row.retrievedAt;
}

function asReadinessEvidence(row: DossierEvidenceRow): ReadinessEvidence {
  return {
    normalizedHash: row.normalizedHash,
    publishedAt: row.publishedAt,
    retrievedAt: row.retrievedAt,
    isOfficialSource: row.isOfficialSource,
    sourceClass: row.sourceClass,
    claimType: row.grade.claimType,
  };
}

function withinDays(value: string | null | undefined, now: Date, days: number) {
  if (!value) return false;
  const time = new Date(value).getTime();
  return Number.isFinite(time) && time >= now.getTime() - days * 86_400_000 && time <= now.getTime() + 366 * 86_400_000;
}

function topicLabel(topic: string) {
  return topic.replaceAll("-", " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

function claimLabel(type: CiClaimType) {
  return ({ 1: "verifiable fact", 2: "self-description", 3: "third-party experience", 4: "opinion" } as const)[type];
}

function knowledgeItem(item: DossierKnowledgeRow): DossierItem {
  return {
    refs: [`knowledge:${item.id}`, ...evidenceRefs(item.sources)],
    text: item.statement,
    label: topicLabel(item.topic),
  };
}

function signalItem(signal: DossierSignalRow): DossierItem {
  return {
    refs: [`signal:${signal.id}`, ...evidenceRefs(signal.evidence)],
    text: signal.statement,
    label: `Claim type ${signal.claimType} · ${claimLabel(signal.claimType)}${signal.unreviewed ? " · AI, unreviewed" : ""}`,
  };
}

function eventItem(event: DossierEventRow): DossierItem {
  return {
    refs: [`event:${event.id}`, ...evidenceRefs(event.evidence)],
    text: event.description,
    label: event.eventType.replaceAll("_", " "),
    date: event.datePrecision === "month" ? event.eventDate.slice(0, 7) : event.eventDate.slice(0, 10),
  };
}

function insightItem(insight: DossierInsightRow): DossierItem {
  return {
    refs: [`insight:${insight.id}`, ...evidenceRefs(insight.evidence)],
    text: `${insight.title}: ${insight.summary}`,
    label: `Insight · score ${insight.finalScore}/100`,
    date: insight.generatedAt.slice(0, 10),
    href: `/competitive-intelligence/insights/${insight.id}`,
  };
}

function unavailableGap(name: "signals" | "events", reason: string | null) {
  const what = name === "signals"
    ? "Accepted signals cannot be counted yet: the signal layer (ci_signals) is not available in this workspace."
    : "Accepted events cannot be counted yet: the event timeline (ci_events) is not available in this workspace.";
  return reason ? `${what} ${reason}` : what;
}

function recentInsights(inputs: DossierInputs, now: Date) {
  return inputs.insights
    .filter((insight) => withinDays(insight.generatedAt, now, DOSSIER_CHANGE_WINDOW_DAYS))
    .sort((left, right) => right.finalScore - left.finalScore || right.generatedAt.localeCompare(left.generatedAt))
    .slice(0, 5);
}

// --- Selection per section -----------------------------------------------------

function select(key: DossierSectionKey, inputs: DossierInputs, now: Date): Selection {
  const base: ReadinessInput = { evidence: [], now, category: inputs.company.category };
  switch (key) {
    case "snapshot": {
      const company = inputs.company;
      const profile = `profile:${company.id}`;
      const items: DossierItem[] = [
        { refs: [profile], label: "Organisation", text: `${company.name}${company.organisationType ? ` · ${company.organisationType}` : ""}${company.category === "industry_governance" ? " · industry governance" : company.isSelf ? " · your company" : " · competitor"}` },
        ...(company.websiteUrl ? [{ refs: [profile], label: "Website", text: company.websiteUrl, href: company.websiteUrl }] : []),
        ...(company.legalEntities.length ? [{ refs: [profile], label: "Legal entities", text: company.legalEntities.join(", ") }] : []),
        ...(company.productUrls.length ? [{ refs: [profile], label: "Product pages", text: company.productUrls.join(", ") }] : []),
        ...(company.notes ? [{ refs: [profile], label: "Notes", text: company.notes }] : []),
        ...inputs.knowledge.map(knowledgeItem),
      ];
      return { items, readiness: base };
    }
    case "promise": {
      const signals = inputs.signals.rows.filter((signal) => signal.claimType === 2);
      return {
        items: signals.map(signalItem),
        readiness: { ...base, acceptedSignals: signals.map((signal) => ({ id: signal.id, claimType: signal.claimType })) },
        note: "Self-description (claim type 2): what they promise, not what the product verifiably does.",
        extraGaps: inputs.signals.available ? [] : [unavailableGap("signals", inputs.signals.reason)],
      };
    }
    case "product": {
      const knowledge = inputs.knowledge.filter((item) => item.topic === "product");
      const signals = inputs.signals.rows.filter((signal) => signal.claimType === 1);
      return {
        items: [...knowledge.map(knowledgeItem), ...signals.map(signalItem)],
        readiness: {
          ...base,
          acceptedSignals: [
            ...knowledge.map((item) => ({ id: item.id, claimType: 1 as const })),
            ...signals.map((signal) => ({ id: signal.id, claimType: signal.claimType })),
          ],
        },
        note: inputs.signals.available ? null : "Signals are not available yet; this section counts accepted knowledge only.",
        extraGaps: [],
      };
    }
    case "how_it_works": {
      const mechanism = inputs.evidence.filter((row) =>
        (row.sourceClass === "product_documentation" || row.sourceClass === "support_site") &&
        (row.grade.reliability === "B" || row.grade.reliability === "C") &&
        (row.grade.claimType === 1 || row.grade.claimType === 3));
      const distinct = new Map<string, DossierEvidenceRow>();
      for (const row of mechanism) if (!distinct.has(row.normalizedHash)) distinct.set(row.normalizedHash, row);
      return {
        items: [...distinct.values()].map((row) => ({
          refs: [evidenceKey(row.id)],
          label: `${row.sourceClass.replaceAll("_", " ")} · ${row.grade.reliability}${row.grade.claimType}`,
          text: row.title,
          date: evidenceDate(row).slice(0, 10),
          href: evidenceHref(row.id),
        })),
        readiness: { ...base, evidence: mechanism.map(asReadinessEvidence) },
      };
    }
    case "market_presence": {
      const events = inputs.events.rows.filter((event) => event.eventType === "event_appearance");
      const knowledge = inputs.knowledge.filter((item) => PRESENCE_TOPICS.has(item.topic));
      return {
        items: [...events.map(eventItem), ...knowledge.map(knowledgeItem)],
        readiness: { ...base, acceptedEvents: [...events, ...knowledge].map((item) => ({ id: item.id })) },
        note: inputs.events.available ? null : "Events are not available yet; this section counts accepted knowledge only.",
        extraGaps: [],
      };
    }
    case "what_is_changing": {
      const events = inputs.events.rows.filter((event) => withinDays(event.eventDate, now, DOSSIER_CHANGE_WINDOW_DAYS));
      const insights = recentInsights(inputs, now);
      const omitted = (inputs.events.uncited ?? []).filter((event) => withinDays(event.eventDate, now, DOSSIER_CHANGE_WINDOW_DAYS));
      return {
        items: [...events.map(eventItem), ...insights.map(insightItem)],
        readiness: { ...base, acceptedEvents: [...events, ...insights].map((item) => ({ id: item.id })), insights },
        note: inputs.events.available
          ? omitted.length ? `${omitted.length} accepted ${omitted.length === 1 ? "event" : "events"} in this window ${omitted.length === 1 ? "is" : "are"} on the Timeline but left out here because ${omitted.length === 1 ? "it cites" : "they cite"} no stored evidence: ${omitted.slice(0, 3).map((event) => event.description).join("; ")}${omitted.length > 3 ? "; …" : ""}. Context › Changes lists them.` : null
          : "Events are not available yet; this section uses ranked insights only.",
        extraGaps: [],
      };
    }
    case "source_register":
      return {
        items: inputs.register.map((row) => ({
          refs: [`${row.kind}:${row.id}`],
          label: `${row.grade.code} · ${row.sourceClass.replaceAll("_", " ")} · ${REGISTER_STATE_LABELS[row.monitoringState]}${row.kind === "candidate" ? " · discovered, not monitored" : ""}`,
          text: `${row.label}: ${row.url}${row.note ? ` (${row.note})` : ""} · ${row.evidenceCount} evidence item${row.evidenceCount === 1 ? "" : "s"}${row.lastSuccessAt ? ` · last successful check ${row.lastSuccessAt.slice(0, 10)}` : row.lastCheckedAt ? ` · last check ${row.lastCheckedAt.slice(0, 10)}` : " · not checked yet"}`,
          href: row.url,
        })),
        readiness: base,
        note: inputs.register.length ? null : "No sources are configured or discovered yet. Run the initial scan or add a source.",
      };
    case "open_gaps":
      return { items: [], readiness: base };
  }
}

function newestEvidence(items: DossierItem[], prose: DossierProseGroup[], citations: Record<string, DossierCitation>, evidence: Map<string, DossierEvidenceRow>) {
  let newest: string | null = null;
  const keys = [...items.flatMap((item) => item.refs), ...prose.flatMap((group) => group.citations)];
  for (const key of keys) {
    const citation = citations[key];
    const ids = citation?.kind === "evidence" ? [citation.id] : citation?.evidence.map((ref) => ref.evidenceId) ?? [];
    for (const id of ids) {
      const row = evidence.get(id);
      if (!row) continue;
      const date = evidenceDate(row);
      if (!newest || date > newest) newest = date;
    }
  }
  return newest;
}

function buildCitations(inputs: DossierInputs): Record<string, DossierCitation> {
  const citations: Record<string, DossierCitation> = {};
  const add = (citation: DossierCitation) => { citations[citation.key] = citation; };
  add({ key: `profile:${inputs.company.id}`, kind: "profile", id: inputs.company.id, label: `${inputs.company.name} profile (manual and reviewed values)`, href: `/competitive-intelligence/companies/${inputs.company.id}`, evidence: [] });
  for (const row of inputs.evidence) add({ key: evidenceKey(row.id), kind: "evidence", id: row.id, label: row.title, href: evidenceHref(row.id), evidence: [{ evidenceId: row.id, excerpt: row.excerpt }] });
  for (const item of inputs.knowledge) {
    add({ key: `knowledge:${item.id}`, kind: "knowledge", id: item.id, label: item.statement, href: null, evidence: item.sources.map(({ evidenceId, excerpt }) => ({ evidenceId, excerpt })) });
    for (const source of item.sources) {
      if (!citations[evidenceKey(source.evidenceId)]) add({ key: evidenceKey(source.evidenceId), kind: "evidence", id: source.evidenceId, label: source.sourceUrl, href: evidenceHref(source.evidenceId), evidence: [{ evidenceId: source.evidenceId, excerpt: source.excerpt }] });
    }
  }
  const linked = (kind: "signal" | "event" | "insight", id: string, label: string, refs: DossierEvidenceRef[], href: string | null) => {
    add({ key: `${kind}:${id}`, kind, id, label, href, evidence: refs });
    for (const ref of refs) {
      if (!citations[evidenceKey(ref.evidenceId)]) add({ key: evidenceKey(ref.evidenceId), kind: "evidence", id: ref.evidenceId, label: `Evidence ${ref.evidenceId}`, href: evidenceHref(ref.evidenceId), evidence: [ref] });
    }
  };
  for (const signal of inputs.signals.rows) linked("signal", signal.id, signal.statement, signal.evidence, null);
  for (const event of inputs.events.rows) linked("event", event.id, event.description, event.evidence, null);
  for (const insight of inputs.insights) linked("insight", insight.id, insight.title, insight.evidence, `/competitive-intelligence/insights/${insight.id}`);
  for (const row of inputs.register) add({ key: `${row.kind}:${row.id}`, kind: row.kind, id: row.id, label: row.label, href: row.url, evidence: [] });
  return citations;
}

/** The material a version was built from. Equal material means "no material change". */
export function dossierMaterial(inputs: DossierInputs, sections: ComposedDossierSection[], citations: Record<string, DossierCitation>): DossierMaterial {
  const company = inputs.company;
  const cited = new Set<string>();
  for (const section of sections) {
    for (const key of [...section.items.flatMap((item) => item.refs), ...section.prose.flatMap((group) => group.citations)]) {
      for (const ref of citations[key]?.evidence ?? []) cited.add(ref.evidenceId);
    }
  }
  return {
    profile: JSON.stringify([company.name, company.websiteUrl, company.organisationType, company.notes, company.legalEntities, company.productUrls, company.socialUrls, company.category, company.isSelf]),
    knowledge: inputs.knowledge.map((item) => item.id).sort(),
    signals: inputs.signals.rows.map((signal) => signal.id).sort(),
    events: inputs.events.rows.map((event) => event.id).sort(),
    insights: inputs.insights.map((insight) => `${insight.id}@${insight.version}`).sort(),
    evidence: [...cited].sort(),
    register: inputs.register.map((row) => `${row.kind}:${row.id}:${row.grade.code}:${row.monitoringState}:${row.note ?? ""}`).sort(),
    signalsAvailable: inputs.signals.available,
    eventsAvailable: inputs.events.available,
  };
}

export function isSameMaterial(previous: unknown, next: DossierMaterial) {
  if (!previous || typeof previous !== "object") return false;
  const keys: (keyof DossierMaterial)[] = ["profile", "knowledge", "signals", "events", "insights", "evidence", "register", "signalsAvailable", "eventsAvailable"];
  const before = previous as Partial<DossierMaterial>;
  return keys.every((key) => JSON.stringify(before[key] ?? null) === JSON.stringify(next[key]));
}

/** Deterministic composition: sections, gap lists, freshness, citations. No AI. */
export function composeDossier(inputs: DossierInputs, now: Date): ComposedDossier {
  const citations = buildCitations(inputs);
  const evidence = new Map(inputs.evidence.map((row) => [row.id, row]));
  const sections: ComposedDossierSection[] = [];
  for (const declaration of DOSSIER_SECTIONS) {
    if (declaration.key === "open_gaps") continue;
    const selection = select(declaration.key, inputs, now);
    const verdict = declaration.readiness.assess(selection.readiness);
    const gaps = [...(selection.extraGaps ?? []), ...verdict.missing];
    const readiness = gaps.length ? "insufficient" : "ready";
    const newestEvidenceAt = declaration.key === "source_register"
      ? inputs.evidence.filter((row) => row.sourceId).map(evidenceDate).sort().at(-1) ?? null
      : newestEvidence(selection.items, [], citations, evidence);
    sections.push({
      key: declaration.key,
      title: declaration.title,
      position: declaration.position,
      question: declaration.question,
      audience: declaration.audience,
      windowDays: declaration.windowDays,
      readiness,
      gaps,
      counts: verdict.counts,
      newestEvidenceAt,
      stale: Boolean(newestEvidenceAt) && !withinDays(newestEvidenceAt, now, declaration.windowDays),
      proseMode: "deterministic",
      note: selection.note ?? null,
      // An unready section shows its gap list, never thin material.
      items: readiness === "ready" ? selection.items : [],
      prose: [],
    });
  }
  sections.push(openGapsSection(sections, inputs.register));
  return { sections, citations, material: dossierMaterial(inputs, sections, citations) };
}

function openGapsSection(sections: ComposedDossierSection[], register: SourceRegisterRow[]): ComposedDossierSection {
  const declaration = dossierSection("open_gaps");
  const gaps: string[] = [];
  for (const section of sections) {
    if (section.readiness === "insufficient") {
      const prefix = section.question ? `${section.title} (unanswered: ${section.question})` : section.title;
      for (const gap of section.gaps) gaps.push(`${prefix}: ${gap}`);
    } else if (section.stale) {
      gaps.push(`${section.title}: the newest cited evidence (${section.newestEvidenceAt?.slice(0, 10)}) is older than the ${section.windowDays}-day window. Recollect or add current sources.`);
    }
  }
  for (const row of register.filter(registerNeedsAttention)) {
    const why = row.monitoringState === "blocked"
      ? "is blocked"
      : row.accessMode === "adapter_required"
        ? "needs an adapter"
        : "needs manual access";
    gaps.push(`Source register: ${row.label} (${row.url}) ${why}.`);
  }
  return {
    key: "open_gaps",
    title: declaration.title,
    position: declaration.position,
    question: null,
    audience: declaration.audience,
    windowDays: declaration.windowDays,
    readiness: "ready",
    gaps,
    counts: { gaps: gaps.length },
    newestEvidenceAt: null,
    stale: false,
    proseMode: "deterministic",
    note: gaps.length ? null : "No open gaps: every section passed its readiness gate and no source needs manual access.",
    items: [],
    prose: [],
  };
}

/** The exact citation set of a version (ci_dossier_evidence rows): evidence id, excerpt and section. */
export function evidenceCitations(composed: Pick<ComposedDossier, "sections" | "citations">) {
  const rows = new Map<string, { sectionKey: DossierSectionKey; evidenceId: string; excerpt: string }>();
  for (const section of composed.sections) {
    const keys = [...section.items.flatMap((item) => item.refs), ...section.prose.flatMap((group) => group.citations)];
    for (const key of keys) {
      for (const ref of composed.citations[key]?.evidence ?? []) {
        const id = `${section.key}|${ref.evidenceId}`;
        if (!rows.has(id) && ref.excerpt.trim()) rows.set(id, { sectionKey: section.key, evidenceId: ref.evidenceId, excerpt: ref.excerpt });
      }
    }
  }
  return [...rows.values()];
}

// --- Citation audit ------------------------------------------------------------

/**
 * Acceptance criterion 3: every claim line and sentence group resolves to stored
 * records. Returns the uncited ones (an empty list is the pass). Gap lists are not
 * claims and are not audited.
 */
export function auditDossierCitations(composed: Pick<ComposedDossier, "sections" | "citations">) {
  const uncited: Array<{ sectionKey: DossierSectionKey; text: string; kind: "item" | "prose" }> = [];
  const resolves = (key: string) => {
    const citation = composed.citations[key];
    if (!citation) return false;
    if (citation.kind === "profile" || citation.kind === "source" || citation.kind === "candidate") return true;
    return citation.evidence.length > 0 || citation.kind === "evidence";
  };
  for (const section of composed.sections) {
    for (const item of section.items) {
      if (!item.refs.some(resolves)) uncited.push({ sectionKey: section.key, text: item.text, kind: "item" });
    }
    for (const group of section.prose) {
      if (!group.citations.length || !group.citations.every(resolves)) uncited.push({ sectionKey: section.key, text: group.text, kind: "prose" });
    }
  }
  return uncited;
}

// --- AI prose ------------------------------------------------------------------

export const ciDossierProseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["groups"],
  properties: {
    groups: {
      type: "array",
      maxItems: 6,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "citations"],
        properties: {
          text: { type: "string", minLength: 1, maxLength: 600 },
          citations: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", minLength: 3, maxLength: 120 } },
        },
      },
    },
  },
} as const;

/** The accepted material a prose task may use: items of one ready section, each with its id. */
export function proseMaterial(section: ComposedDossierSection, citations: Record<string, DossierCitation>) {
  const material = new Map<string, string>();
  for (const item of section.items) {
    for (const key of item.refs) {
      const citation = citations[key];
      if (!citation) continue;
      const excerpts = citation.evidence.map((ref) => ref.excerpt).join(" … ");
      const text = citation.kind === "evidence" || citation.kind === "source" || citation.kind === "candidate"
        ? [item.label, item.text, excerpts].filter(Boolean).join(" — ")
        : citation.kind === "profile"
          ? [item.label, item.text].filter(Boolean).join(": ")
          : [citation.label, item.text !== citation.label ? item.text : "", excerpts].filter(Boolean).join(" — ");
      material.set(key, material.has(key) ? `${material.get(key)} | ${text}` : text);
    }
  }
  return [...material].map(([id, text]) => ({ id, text }));
}

export type ProseDropReason = "no_valid_citation" | "unknown_citation" | "unsupported_number" | "empty_text" | "duplicate";

/**
 * Deterministic validation of AI sentence groups: every group must cite only ids from
 * the section's material, must cite at least one, and every number it states must
 * appear in the cited material (no new facts through composition). Groups that fail
 * are dropped and reported, never repaired.
 */
export function validateProseGroups(output: unknown, material: Array<{ id: string; text: string }>) {
  const allowed = new Map(material.map((entry) => [entry.id, entry.text]));
  const kept: DossierProseGroup[] = [];
  const dropped: Array<{ text: string; reason: ProseDropReason }> = [];
  const groups = output && typeof output === "object" && Array.isArray((output as { groups?: unknown }).groups)
    ? (output as { groups: unknown[] }).groups
    : [];
  const seen = new Set<string>();
  for (const raw of groups.slice(0, 6)) {
    const group = raw && typeof raw === "object" ? raw as { text?: unknown; citations?: unknown } : {};
    const text = typeof group.text === "string" ? group.text.trim().replace(/\s+/g, " ").slice(0, 600) : "";
    if (!text) {
      dropped.push({ text: "", reason: "empty_text" });
      continue;
    }
    const cited = Array.isArray(group.citations) ? [...new Set(group.citations.filter((value): value is string => typeof value === "string").map((value) => value.trim()))] : [];
    if (!cited.length) {
      dropped.push({ text, reason: "no_valid_citation" });
      continue;
    }
    if (cited.some((key) => !allowed.has(key))) {
      dropped.push({ text, reason: "unknown_citation" });
      continue;
    }
    const support = normalizeEvidenceText(cited.map((key) => allowed.get(key)).join(" ")).toLowerCase();
    const numbers = text.match(/\d+(?:[.,]\d+)*/g) ?? [];
    if (numbers.some((number) => !support.includes(number.toLowerCase()))) {
      dropped.push({ text, reason: "unsupported_number" });
      continue;
    }
    const fingerprint = text.toLowerCase();
    if (seen.has(fingerprint)) {
      dropped.push({ text, reason: "duplicate" });
      continue;
    }
    seen.add(fingerprint);
    kept.push({ text, citations: cited });
  }
  return { kept, dropped };
}

// --- Markdown ------------------------------------------------------------------

export interface DossierHeader {
  companyName: string;
  version: number;
  composedAt: string;
  compositionMode: "deterministic" | "ai_prose";
  noMaterialChange: boolean;
  companyStatus: "active" | "archived";
  latestBrief?: { id: string; version: number; generatedAt: string } | null;
}

function shortRef(key: string) {
  const [kind, id = ""] = key.split(":");
  return `${kind}:${id.slice(0, 8)}`;
}

export function renderDossierMarkdown(header: DossierHeader, composed: Pick<ComposedDossier, "sections" | "citations">) {
  const lines: string[] = [
    `# ${header.companyName} company dossier`,
    "",
    `Version ${header.version} · composed ${header.composedAt.slice(0, 10)} · ${header.compositionMode === "ai_prose"
      ? "AI prose over accepted material; every sentence group cites stored records."
      : "Deterministic dossier: structured lists from accepted material, no AI prose."}`,
  ];
  if (header.companyStatus === "archived") lines.push("", "_Archived company: this dossier is kept read-only and is not recomposed._");
  if (header.noMaterialChange) lines.push("", "_No material change since the previous version._");
  if (header.latestBrief) lines.push("", `Latest competitive brief: version ${header.latestBrief.version}, ${header.latestBrief.generatedAt.slice(0, 10)} (/competitive-intelligence/briefs/${header.latestBrief.id}).`);
  for (const section of composed.sections) {
    lines.push("", `## ${section.position}. ${section.title}`, "");
    const freshness = section.newestEvidenceAt ? `newest evidence ${section.newestEvidenceAt.slice(0, 10)}${section.stale ? " (stale)" : ""}` : "no dated evidence";
    lines.push(`_Audience: ${section.audience.map((tag) => DOSSIER_AUDIENCE_LABELS[tag]).join(", ")} · ${section.readiness === "ready" ? "ready" : "not enough evidence"} · ${freshness}_`, "");
    if (section.key === "open_gaps") {
      if (section.gaps.length) lines.push(...section.gaps.map((gap) => `- ${gap}`));
      else lines.push(section.note ?? "No open gaps.");
      continue;
    }
    if (section.readiness === "insufficient") {
      lines.push("**Not enough evidence yet.** This section renders once these are met:", "", ...section.gaps.map((gap) => `- ${gap}`));
      continue;
    }
    if (section.note) lines.push(`_${section.note}_`, "");
    for (const group of section.prose) lines.push(`${group.text} [${group.citations.map(shortRef).join(", ")}]`, "");
    if (!section.items.length) lines.push("Nothing recorded yet.");
    for (const item of section.items) {
      lines.push(`- ${item.label ? `**${item.label}:** ` : ""}${item.text}${item.date ? ` (${item.date})` : ""} [${item.refs.map(shortRef).join(", ")}]`);
    }
    const evidenceKeys = [...new Set([...section.items.flatMap((item) => item.refs), ...section.prose.flatMap((group) => group.citations)]
      .flatMap((key) => (composed.citations[key]?.evidence ?? []).map((ref) => evidenceKey(ref.evidenceId))))];
    if (evidenceKeys.length) {
      lines.push("", "Evidence cited:");
      for (const key of evidenceKeys) {
        const citation = composed.citations[key];
        lines.push(`- [${shortRef(key)}] ${citation?.label ?? key}`);
      }
    }
  }
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
