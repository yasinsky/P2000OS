import { z } from "zod";
import { AVATAR_FACES, isAvatar } from "./avatar";
import { PersonaError } from "./knowledge";
import { JOURNEY_STAGES, TOPICS, type Confidence, type KnowledgeBlock, type Persona, type PersonaKind, type PersonaSource, type Proposal, type Topic } from "./types";

// The persona wizard: a resumable draft that collects evidence, has AI propose sourced claims, and
// publishes a persona only from what the person reviewed. Pure logic; storage and AI live elsewhere.

export const WIZARD_STEPS = [
  ["frame", "Frame"], ["plan", "Evidence plan"], ["upload", "Upload"], ["check", "Sample check"],
  ["draft", "AI draft"], ["review", "Review"], ["committee", "Buying committee"], ["publish", "Avatar & publish"],
] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number][0];

export const EVIDENCE_TYPES = {
  cv: {
    label: "CVs / LinkedIn profiles", noun: ["CV or profile", "CVs or profiles"], hint: "People who hold this role today. Exported LinkedIn PDFs work.",
    feeds: "Professional context, business profile, trusted channels", minimum: 5, target: 12, aiChars: 6000,
  },
  job_description: {
    label: "Job descriptions", noun: ["job description", "job descriptions"], hint: "Open or recent postings for this role at companies in your ICP.",
    feeds: "Priorities, jobs to be done, stakeholders", minimum: 2, target: 4, aiChars: 8000,
  },
  company_report: {
    label: "Public company reports", noun: ["company report", "company reports"], hint: "Annual or IR reports from listed companies in your ICP. Upload the PDF or paste its link.",
    feeds: "ICP characteristics, buying triggers, business priorities", minimum: 2, target: 4, aiChars: 14000,
  },
  interview_notes: {
    label: "Interview and call notes", noun: ["set of notes", "sets of notes"], hint: "Customer interviews, call transcripts, win/loss notes.",
    feeds: "Challenges, objections, messaging, sales notes", minimum: 0, target: 3, aiChars: 10000,
  },
  persona_doc: {
    label: "Existing persona document", noun: ["persona document", "persona documents"], hint: "A persona you already wrote; used as a starting draft, still reviewed claim by claim.",
    feeds: "Everything, as a starting draft", minimum: 0, target: 1, aiChars: 14000,
  },
} as const;
export type EvidenceType = keyof typeof EVIDENCE_TYPES;
export const EVIDENCE_TYPE_KEYS = Object.keys(EVIDENCE_TYPES) as [EvidenceType, ...EvidenceType[]];

/** Hard ceilings for one AI run: the cost cap handed to the router and the text sent. */
export const WIZARD_AI_MAX_COST_USD = 0.5;
export const WIZARD_AI_MAX_CHARS = 150_000;
export const WIZARD_MAX_SOURCES = 40;
export const WIZARD_MAX_CLAIMS = 40;

export type WizardSourceRef = {
  id: string; title: string; fileName: string | null; evidenceType: EvidenceType;
  region: string; vertical: string; chars: number; redactions: number; addedAt: string;
};
export type DraftClaim = {
  id: string; category: Topic; title: string; content: string; kind: "observation" | "inference";
  confidence: Confidence; sourceId: string; excerpt: string; decision: "pending" | "accepted" | "rejected"; edited?: boolean;
};
export type WizardProfile = {
  summary: string; primaryPainPoint: string; primaryValueAngle: string; roles: string[]; stakeholders: string[];
  companyCharacteristics: Record<string, string>; purchaseCycle: Persona["purchaseCycle"];
};
export type WizardAiRun = {
  taskId: string | null; ranAt: string; model: string | null; costUsd: number | null;
  sourcesSent: number; charsSent: number; claimsDropped: number; note: string | null;
};
export type WizardDraft = {
  id: string; revision: number; createdAt: string; updatedAt: string; step: WizardStep;
  frame: { kind: PersonaKind; title: string; roleGroup: string; segment: string; region: string; vertical: string };
  sources: WizardSourceRef[]; ai: WizardAiRun | null; profile: WizardProfile; claims: DraftClaim[];
  avatar: string; personaId: string | null;
};

const text = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) => z.string().trim().max(max).default("");
const list = (items: number, max: number) => z.array(z.string().trim().min(1).max(max)).max(items);
const topics = Object.keys(TOPICS) as [Topic, ...Topic[]];
const stageIds = JOURNEY_STAGES.map(([id]) => id) as [string, ...string[]];

export const frameSchema = z.object({
  kind: z.enum(["buyer", "user"]), title: text(140), roleGroup: text(100), segment: text(1000),
  region: optional(120), vertical: optional(120),
  /** Chosen by the browser before it asks, so a repeated request finds the draft instead of starting a second one. */
  draftId: z.string().uuid().optional(),
});
/** The persona a draft publishes as: the same every time, so a retried publish finds it instead of creating a duplicate. */
export const publishedPersonaId = (draftId: string) => `p-${draftId}`;
const revision = z.number().int().positive();
export const wizardActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("frame"), revision }).extend(frameSchema.shape),
  z.object({ action: z.literal("step"), revision, step: z.enum(WIZARD_STEPS.map(([id]) => id) as [WizardStep, ...WizardStep[]]) }),
  z.object({ action: z.literal("tagSource"), revision, sourceId: text(200), evidenceType: z.enum(EVIDENCE_TYPE_KEYS), region: optional(120), vertical: optional(120) }),
  z.object({ action: z.literal("removeSource"), revision, sourceId: text(200) }),
  z.object({ action: z.literal("draft"), revision }),
  z.object({
    action: z.literal("claim"), revision, claimId: text(200), decision: z.enum(["pending", "accepted", "rejected"]),
    title: text(160).optional(), content: text(6000).optional(),
  }),
  z.object({
    action: z.literal("profile"), revision, summary: optional(2000), primaryPainPoint: optional(600), primaryValueAngle: optional(600),
    roles: list(8, 60), stakeholders: list(16, 80),
    purchaseCycle: z.array(z.object({ stepId: z.enum(stageIds), roleBadges: list(6, 60), contribution: text(600) })).max(JOURNEY_STAGES.length),
  }),
  z.object({ action: z.literal("avatar"), revision, avatar: z.string().refine(isAvatar, "Choose one of the offered faces.") }),
  z.object({ action: z.literal("publish"), revision }),
]);
export type WizardAction = z.infer<typeof wizardActionSchema>;

export function newDraft({ draftId: _draftId, ...frame }: z.infer<typeof frameSchema>, id: string, now: string): WizardDraft {
  void _draftId;
  return {
    id, revision: 1, createdAt: now, updatedAt: now, step: "plan", frame, sources: [], ai: null,
    profile: { summary: "", primaryPainPoint: "", primaryValueAngle: "", roles: frame.kind === "user" ? ["end user"] : [], stakeholders: [], companyCharacteristics: {}, purchaseCycle: [] },
    claims: [], avatar: "", personaId: null,
  };
}

export type Coverage = {
  rows: { type: EvidenceType; label: string; count: number; minimum: number; target: number; state: "missing" | "minimum" | "target" }[];
  total: number; meetsMinimum: boolean; shortfalls: string[];
};
export function coverage(sources: Pick<WizardSourceRef, "evidenceType">[]): Coverage {
  const rows = EVIDENCE_TYPE_KEYS.map((type) => {
    const { label, minimum, target } = EVIDENCE_TYPES[type];
    const count = sources.filter((source) => source.evidenceType === type).length;
    return { type, label, count, minimum, target, state: count >= target ? "target" as const : count >= minimum ? "minimum" as const : "missing" as const };
  });
  const shortfalls = rows.filter((row) => row.count < row.minimum).map((row) => `${row.minimum - row.count} more ${EVIDENCE_TYPES[row.type].noun[row.minimum - row.count === 1 ? 0 : 1]}`);
  return { rows, total: sources.length, meetsMinimum: shortfalls.length === 0, shortfalls };
}

const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

/** The excerpt as it stands in the source (whitespace-normalised), or null when the source never says it. */
export function verifiedExcerpt(content: string, excerpt: string): string | null {
  const wanted = collapse(excerpt);
  if (wanted.length < 12) return null;
  return collapse(content).includes(wanted) ? wanted : null;
}

/** What one AI run may read: every source trimmed to its type's allowance, within the overall ceiling. */
export function aiPayload(sources: PersonaSource[], refs: WizardSourceRef[]) {
  const byId = new Map(sources.map((source) => [source.id, source]));
  let budget = WIZARD_AI_MAX_CHARS;
  const documents: { id: string; sourceId: string; type: EvidenceType; title: string; text: string }[] = [];
  for (const ref of refs) {
    const source = byId.get(ref.id);
    if (!source || budget <= 500) continue;
    const body = collapse(source.content).slice(0, Math.min(EVIDENCE_TYPES[ref.evidenceType].aiChars, budget));
    budget -= body.length;
    documents.push({ id: `d${documents.length + 1}`, sourceId: ref.id, type: ref.evidenceType, title: ref.title, text: body });
  }
  return { documents, chars: WIZARD_AI_MAX_CHARS - budget, skipped: refs.length - documents.length };
}

export type AiDraftOutput = {
  summary: string; primaryPainPoint: string; primaryValueAngle: string; buyingRoles: string[]; stakeholders: string[];
  companyCharacteristics: { name: string; value: string }[];
  claims: { category: string; title: string; content: string; kind: string; confidence: string; documentId: string; excerpt: string }[];
  purchaseCycle: { stepId: string; roles: string[]; contribution: string }[];
};

/** Turns a model answer into draft content, keeping only claims whose excerpt is really in the cited source. */
export function applyAiDraft(
  draft: WizardDraft, output: AiDraftOutput, payload: ReturnType<typeof aiPayload>, sources: PersonaSource[],
  run: Pick<WizardAiRun, "taskId" | "model" | "costUsd">, newId: () => string, now: string,
): WizardDraft {
  const documents = new Map(payload.documents.map((document) => [document.id, document.sourceId]));
  const content = new Map(sources.map((source) => [source.id, source.content]));
  const claims: DraftClaim[] = []; let dropped = 0;
  for (const claim of (output.claims ?? []).slice(0, WIZARD_MAX_CLAIMS)) {
    const sourceId = documents.get(claim.documentId);
    const excerpt = sourceId ? verifiedExcerpt(content.get(sourceId) ?? "", claim.excerpt ?? "") : null;
    const category = (topics as string[]).includes(claim.category) ? claim.category as Topic : null;
    if (!sourceId || !excerpt || !category || !claim.title?.trim() || !claim.content?.trim()) { dropped += 1; continue; }
    claims.push({
      id: newId(), category, title: claim.title.trim().slice(0, 160), content: claim.content.trim().slice(0, 6000),
      kind: claim.kind === "observation" ? "observation" : "inference",
      confidence: claim.confidence === "high" || claim.confidence === "low" ? claim.confidence : "medium",
      sourceId, excerpt: excerpt.slice(0, 6000), decision: "pending",
    });
  }
  const clean = (values: unknown, items: number, max: number) =>
    [...new Set((Array.isArray(values) ? values : []).map((value) => String(value).trim().slice(0, max)).filter(Boolean))].slice(0, items);
  const buyer = draft.frame.kind === "buyer";
  return {
    ...draft, revision: draft.revision + 1, updatedAt: now, step: "review", claims,
    profile: {
      summary: String(output.summary ?? "").trim().slice(0, 2000),
      primaryPainPoint: String(output.primaryPainPoint ?? "").trim().slice(0, 600),
      primaryValueAngle: String(output.primaryValueAngle ?? "").trim().slice(0, 600),
      roles: buyer ? clean(output.buyingRoles, 8, 60) : ["end user"],
      stakeholders: clean(output.stakeholders, 16, 80),
      companyCharacteristics: Object.fromEntries((output.companyCharacteristics ?? []).slice(0, 12)
        .filter((item) => item?.name?.trim() && item?.value?.trim()).map((item) => [item.name.trim().slice(0, 60), item.value.trim().slice(0, 300)])),
      purchaseCycle: buyer ? (output.purchaseCycle ?? [])
        .filter((stage, index, all) => (stageIds as string[]).includes(stage.stepId) && stage.contribution?.trim() && all.findIndex((other) => other.stepId === stage.stepId) === index)
        .map((stage) => ({ stepId: stage.stepId, roleBadges: clean(stage.roles, 6, 60), contribution: stage.contribution.trim().slice(0, 600) })) : [],
    },
    ai: { ...run, ranAt: now, sourcesSent: payload.documents.length, charsSent: payload.chars, claimsDropped: dropped,
      note: payload.skipped ? `${payload.skipped} document${payload.skipped === 1 ? " was" : "s were"} left out to stay within the size limit of one run.` : null },
  };
}

function stale(draft: WizardDraft, given: number) {
  if (draft.personaId) throw new PersonaError("This draft was already published.", 409);
  if (draft.revision !== given) throw new PersonaError("This draft changed in another tab. Reload to continue.", 409);
}

/** Every draft change except the AI run, source upload and publish, which need storage or the model. */
export function reduceDraft(draft: WizardDraft, action: Exclude<WizardAction, { action: "draft" | "publish" }>, now: string): WizardDraft {
  stale(draft, action.revision);
  const next = { ...draft, revision: draft.revision + 1, updatedAt: now };
  switch (action.action) {
    case "frame": {
      const { kind, title, roleGroup, segment, region, vertical } = action;
      const profile = kind === draft.frame.kind ? draft.profile
        : { ...draft.profile, roles: kind === "user" ? ["end user"] : [], purchaseCycle: kind === "user" ? [] : draft.profile.purchaseCycle };
      return { ...next, frame: { kind, title, roleGroup, segment, region, vertical }, profile };
    }
    case "step": return { ...next, step: action.step };
    case "tagSource": {
      if (!draft.sources.some((source) => source.id === action.sourceId)) throw new PersonaError("That document is no longer part of this draft.", 404);
      return { ...next, sources: draft.sources.map((source) => source.id === action.sourceId
        ? { ...source, evidenceType: action.evidenceType, region: action.region, vertical: action.vertical } : source) };
    }
    case "removeSource":
      return { ...next, sources: draft.sources.filter((source) => source.id !== action.sourceId), claims: draft.claims.filter((claim) => claim.sourceId !== action.sourceId) };
    case "claim": {
      if (!draft.claims.some((claim) => claim.id === action.claimId)) throw new PersonaError("That claim is no longer part of this draft.", 404);
      return { ...next, claims: draft.claims.map((claim) => claim.id !== action.claimId ? claim : {
        ...claim, decision: action.decision, title: action.title ?? claim.title, content: action.content ?? claim.content,
        edited: claim.edited || (action.content !== undefined && action.content !== claim.content) || (action.title !== undefined && action.title !== claim.title),
        // Reworded by the person: it is now their reading of the source, not the source's own statement.
        kind: action.content !== undefined && action.content !== claim.content ? "inference" : claim.kind,
      }) };
    }
    case "profile": {
      const buyer = draft.frame.kind === "buyer";
      if (buyer && !action.roles.length) throw new PersonaError("Enter at least one buying role.");
      return { ...next, profile: {
        ...draft.profile, summary: action.summary, primaryPainPoint: action.primaryPainPoint, primaryValueAngle: action.primaryValueAngle,
        roles: buyer ? action.roles : ["end user"], stakeholders: action.stakeholders, purchaseCycle: buyer ? action.purchaseCycle : [],
      } };
    }
    case "avatar": return { ...next, avatar: action.avatar };
  }
}

export function addSourceToDraft(draft: WizardDraft, ref: WizardSourceRef, revisionGiven: number, now: string): WizardDraft {
  stale(draft, revisionGiven);
  if (draft.sources.length >= WIZARD_MAX_SOURCES) throw new PersonaError(`A persona draft holds up to ${WIZARD_MAX_SOURCES} documents. Remove one first.`, 413);
  return { ...draft, revision: draft.revision + 1, updatedAt: now, sources: [...draft.sources, ref] };
}

/** The persona a draft publishes: accepted claims become knowledge, undecided ones wait in the review queue. */
export function publishPersona(draft: WizardDraft, sources: PersonaSource[], personaId: string, now: string): Persona {
  if (draft.personaId) throw new PersonaError("This draft was already published.", 409);
  if (!draft.profile.summary.trim()) throw new PersonaError("Add a one-paragraph summary before publishing.");
  const buyer = draft.frame.kind === "buyer";
  if (buyer && !draft.profile.roles.length) throw new PersonaError("Enter at least one buying role before publishing.");
  const byId = new Map(sources.map((source) => [source.id, source]));
  const reference = (claim: DraftClaim) => {
    const source = byId.get(claim.sourceId);
    return {
      documentId: claim.sourceId, documentTitle: source?.title ?? "Removed document", documentUrl: source?.sourceUrl ?? "",
      sourceType: source?.sourceType ?? "research_note", excerpt: claim.excerpt, processedAt: now, confidence: claim.confidence,
    };
  };
  const blocks: KnowledgeBlock[] = []; const proposals: Proposal[] = [];
  for (const claim of draft.claims) {
    if (!byId.has(claim.sourceId)) continue;
    if (claim.decision === "accepted") {
      blocks.push({ id: `fact:${claim.id}`, category: claim.category, title: claim.title, content: claim.content, sources: [reference(claim)],
        confidence: claim.confidence, lastUpdated: now, status: "accepted", kind: claim.kind });
    }
    proposals.push({ id: claim.id, blockId: null, category: claim.category, title: claim.title, before: null, after: claim.content,
      source: reference(claim), confidence: claim.confidence, kind: claim.kind, status: claim.decision,
      createdAt: draft.ai?.ranAt ?? now, decidedAt: claim.decision === "pending" ? null : now });
  }
  const { region, vertical } = draft.frame;
  return {
    id: personaId, kind: draft.frame.kind, avatar: isAvatar(draft.avatar) ? draft.avatar : AVATAR_FACES[0],
    title: draft.frame.title, roleGroup: draft.frame.roleGroup, summary: draft.profile.summary,
    roleInBuyingProcess: buyer ? draft.profile.roles : ["end user"],
    primaryPainPoint: draft.profile.primaryPainPoint, primaryValueAngle: draft.profile.primaryValueAngle,
    stakeholders: draft.profile.stakeholders,
    // Below the evidence minimum the profile stays a labelled hypothesis.
    hypothesis: !coverage(draft.sources).meetsMinimum || !blocks.length,
    icp: {
      segment: draft.frame.segment,
      companyCharacteristics: { ...(region ? { region } : {}), ...(vertical ? { vertical } : {}), ...draft.profile.companyCharacteristics },
      salesNotes: {}, localizedVariations: [],
    },
    purchaseCycle: buyer ? draft.profile.purchaseCycle : [],
    blocks, proposals, revision: 1, createdAt: now, updatedAt: now,
  };
}
