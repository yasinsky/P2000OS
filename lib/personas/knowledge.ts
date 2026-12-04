import { z } from "zod";
import { TOPICS, type Persona, type Proposal } from "./types";

const text = (max: number) => z.string().trim().min(1).max(max);
const url = z.string().trim().max(2000).refine((value) => {
  if (!value) return true;
  try { return ["https:", "http:"].includes(new URL(value).protocol); } catch { return false; }
}, "Use an http or https source URL.");
export const createPersonaSchema = z.object({
  title: text(140), roleGroup: text(100), summary: text(2000),
  roles: text(300).refine((value) => value.split(",").some((role) => role.trim()), "Enter at least one buying role."), segment: text(1000),
});
export const editPersonaSchema = createPersonaSchema.extend({
  action: z.literal("edit"), revision: z.number().int().positive(),
});
export const personaLifecycleSchema = z.object({
  action: z.enum(["archive", "restore"]), revision: z.number().int().positive(),
});
export const proposalSchema = z.object({
  revision: z.number().int().positive(), blockId: z.string().max(200).nullable().default(null),
  category: z.enum(Object.keys(TOPICS) as [keyof typeof TOPICS, ...(keyof typeof TOPICS)[]]),
  title: text(160), after: text(6000), confidence: z.enum(["high", "medium", "low"]),
  kind: z.enum(["observation", "inference", "conflict"]),
  sourceTitle: text(300), sourceUrl: url.default(""), excerpt: text(6000),
  sourceId: z.string().max(200).optional(), evidenceId: z.string().max(200).optional(),
}).refine((v) => !(v.sourceId && v.evidenceId), "Choose one evidence source.");
export const decisionSchema = z.object({
  revision: z.number().int().positive(), proposalId: text(200), decision: z.enum(["accepted", "rejected"]),
});
export class PersonaError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export function makePersona(input: z.infer<typeof createPersonaSchema>, id: string, now: string): Persona {
  return {
    id, title: input.title, roleGroup: input.roleGroup, summary: input.summary,
    roleInBuyingProcess: input.roles.split(",").map((s) => s.trim()).filter(Boolean),
    primaryPainPoint: "", primaryValueAngle: "", stakeholders: [], hypothesis: true,
    icp: { segment: input.segment, companyCharacteristics: {}, salesNotes: {}, localizedVariations: [] },
    purchaseCycle: [], blocks: [], proposals: [], revision: 1, createdAt: now, updatedAt: now,
  };
}
export function editPersona(persona: Persona, input: z.infer<typeof editPersonaSchema>, now: string): Persona {
  if (input.revision !== persona.revision) throw new PersonaError("This persona changed. Reload before correcting its definition.", 409);
  if (persona.archivedAt) throw new PersonaError("Restore this persona before changing it.", 409);
  return {
    ...persona, title: input.title, roleGroup: input.roleGroup, summary: input.summary,
    roleInBuyingProcess: input.roles.split(",").map((role) => role.trim()).filter(Boolean),
    icp: { ...persona.icp, segment: input.segment }, revision: persona.revision + 1, updatedAt: now,
  };
}
export function changePersonaLifecycle(persona: Persona, input: z.infer<typeof personaLifecycleSchema>, now: string): Persona {
  if (input.revision !== persona.revision) throw new PersonaError("This persona changed. Reload before changing its archive state.", 409);
  if (Boolean(persona.archivedAt) === (input.action === "archive")) throw new PersonaError("This persona's archive state already changed. Reload the latest version.", 409);
  return { ...persona, archivedAt: input.action === "archive" ? now : null, revision: persona.revision + 1, updatedAt: now };
}

export function needsPersonaValidation(block: Persona["blocks"][number]) {
  return block.status === "needs_review" || !block.sources.some((source) => source.documentId !== "needs-source");
}
export function personaWork(persona: Persona) {
  return {
    decisions: persona.proposals.filter((proposal) => proposal.status === "pending"),
    validation: persona.blocks.filter(needsPersonaValidation),
  };
}
export function pendingDecisionLabel(count: number) {
  return `${count} pending decision${count === 1 ? "" : "s"}`;
}
export function validationClaimLabel(count: number) {
  return `${count} claim${count === 1 ? "" : "s"} needing validation`;
}
export function addProposal(persona: Persona, input: z.infer<typeof proposalSchema>, id: string, now: string): Persona {
  if (persona.archivedAt) throw new PersonaError("Restore this persona before adding evidence.", 409);
  const block = input.blockId ? persona.blocks.find((b) => b.id === input.blockId) : null;
  if (input.blockId && !block) throw new PersonaError("That knowledge block no longer exists.", 404);
  if (block && block.category !== input.category) throw new PersonaError("Use the existing block’s topic for an update.");
  if (persona.proposals.some((p) => p.status === "pending" && p.after === input.after && p.blockId === input.blockId)) {
    throw new PersonaError("This update is already waiting for review.", 409);
  }
  const proposal: Proposal = {
    id, blockId: input.blockId, category: input.category, title: input.title, before: block?.content ?? null,
    after: input.after, confidence: input.confidence, kind: input.kind, status: "pending", createdAt: now, decidedAt: null,
    source: { documentId: input.sourceId ?? (input.evidenceId ? `market:${input.evidenceId}` : `note:${id}`),
      documentTitle: input.sourceTitle, documentUrl: input.sourceUrl, sourceType: input.evidenceId ? "market_signal" : "research_note",
      excerpt: input.excerpt, processedAt: now, confidence: input.confidence },
  };
  return { ...persona, proposals: [proposal, ...persona.proposals], revision: persona.revision + 1, updatedAt: now };
}
export function decideProposal(persona: Persona, input: z.infer<typeof decisionSchema>, now: string): Persona {
  if (persona.archivedAt) throw new PersonaError("Restore this persona before reviewing proposals.", 409);
  const proposal = persona.proposals.find((p) => p.id === input.proposalId);
  if (!proposal) throw new PersonaError("Update not found.", 404);
  if (proposal.status !== "pending") throw new PersonaError("This update has already been reviewed.", 409);
  const existing = persona.blocks.find((b) => b.id === proposal.blockId);
  if (input.decision === "accepted" && proposal.blockId && (!existing || existing.content !== proposal.before)) {
    throw new PersonaError("The original knowledge changed. Reject this proposal and submit an update against the current version.", 409);
  }
  const blocks = [...persona.blocks];
  if (input.decision === "accepted") {
    const block = { id: existing?.id ?? `fact:${proposal.id}`, category: proposal.category, title: proposal.title,
      content: proposal.after, sources: [...(existing?.sources ?? []), proposal.source], confidence: proposal.confidence,
      status: "accepted" as const, kind: proposal.kind, lastUpdated: now };
    if (existing) blocks[blocks.findIndex((b) => b.id === existing.id)] = block;
    else blocks.push(block);
  }
  return { ...persona, blocks, revision: persona.revision + 1, updatedAt: now,
    proposals: persona.proposals.map((p) => p.id === proposal.id ? { ...p, status: input.decision, decidedAt: now } : p) };
}
export function sharedKnowledge(persona: Persona) {
  const knowledge = persona.blocks.filter((block) => !needsPersonaValidation(block));
  return {
    id: persona.id, title: persona.title, roleGroup: persona.roleGroup, hypothesis: persona.hypothesis,
    revision: persona.revision, updatedAt: persona.updatedAt, knowledge,
    journey: persona.purchaseCycle.map((stage) => ({ ...stage, basis: "prototype_mapping" as const, requiresValidation: true })),
    pendingUpdates: persona.proposals.filter((p) => p.status === "pending").length,
    unresolvedKnowledge: persona.blocks.length - knowledge.length,
  };
}
export function matchesPersona(persona: Persona, query: string) {
  return JSON.stringify([persona.title, persona.roleGroup, persona.summary, persona.roleInBuyingProcess, persona.icp, persona.blocks, persona.stakeholders])
    .toLowerCase().includes(query.trim().toLowerCase());
}

/**
 * After a lost response or a revision conflict, the server copy is the truth. These read it
 * back so the screen can say what actually happened instead of asking the user to start over.
 */
export function findSavedProposal(persona: Persona, input: { blockId?: string | null; after: string; category: string }) {
  const blockId = input.blockId ?? null;
  return persona.proposals.find((p) => p.status === "pending" && p.after === input.after && p.blockId === blockId && p.category === input.category) ?? null;
}
export function proposalOutcome(persona: Persona, proposalId: string): "pending" | "accepted" | "rejected" | "missing" {
  const proposal = persona.proposals.find((p) => p.id === proposalId);
  return proposal ? proposal.status : "missing";
}
