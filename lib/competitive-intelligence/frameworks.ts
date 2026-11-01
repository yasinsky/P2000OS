import type { AiReasoningRouter } from "../ai-routing/router";
import { composeDossier, proseMaterial, validateProseGroups, type DossierInputs, type DossierSectionKey } from "./dossier-composition";
import { MAX_FRAMEWORK_COMPANIES, SWOT_QUADRANTS, type FrameworkLine, type FrameworkPlacement, type FrameworkResult, type FrameworkTemplate, type SwotKey } from "./framework-format";
import { CI_MODULE_ID, CiValidationError } from "./types";

/**
 * SWOT and a two-axis quadrant, over companies you choose. Built on dossier composition:
 * the model only sees material from ready dossier sections, every line must cite it, and
 * what isn't known is listed as a gap. Results aren't stored; you read and paste them.
 */

export const MIN_FRAMEWORK_MATERIAL = 3;
export const FRAMEWORK_INSTRUCTION_VERSION = "ci-frameworks-v1";

const MATERIAL_SECTIONS: readonly DossierSectionKey[] = ["snapshot", "promise", "product", "market_presence", "what_is_changing"];
const MAX_MATERIAL_PER_COMPANY = 40;
const MAX_MATERIAL_CHARS = 400;

const group = {
  type: "object",
  additionalProperties: false,
  required: ["text", "citations"],
  properties: {
    text: { type: "string", minLength: 1, maxLength: 400 },
    citations: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", minLength: 3, maxLength: 120 } },
  },
} as const;
const groups = { type: "array", maxItems: 5, items: group } as const;

const swotSchema = {
  type: "object",
  additionalProperties: false,
  required: ["strengths", "weaknesses", "opportunities", "threats"],
  properties: { strengths: groups, weaknesses: groups, opportunities: groups, threats: groups },
} as const;

const quadrantSchema = {
  type: "object",
  additionalProperties: false,
  required: ["placements"],
  properties: {
    placements: {
      type: "array",
      maxItems: MAX_FRAMEWORK_COMPANIES,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["companyId", "x", "y", "text", "citations"],
        properties: {
          companyId: { type: "string", minLength: 1, maxLength: 100 },
          x: { type: "number", minimum: 0, maximum: 100 },
          y: { type: "number", minimum: 0, maximum: 100 },
          text: group.properties.text,
          citations: group.properties.citations,
        },
      },
    },
  },
} as const;

export interface FrameworkMaterial {
  companyId: string;
  companyName: string;
  items: Array<{ id: string; text: string }>;
  /** Citation keys of Signals filed by AI and not yet confirmed. */
  unreviewed: string[];
  sources: Record<string, { label: string; href: string | null }>;
  gaps: string[];
}

export function frameworkMaterial(inputs: DossierInputs, now: Date): FrameworkMaterial {
  const composed = composeDossier(inputs, now);
  const items = new Map<string, string>();
  const gaps: string[] = [];
  for (const section of composed.sections) {
    if (!MATERIAL_SECTIONS.includes(section.key)) continue;
    if (section.readiness === "insufficient") gaps.push(`${inputs.company.name}: ${section.title}: ${section.gaps[0]}`);
    for (const entry of proseMaterial(section, composed.citations)) {
      if (entry.id.startsWith("profile:") || entry.id.startsWith("evidence:")) continue;
      items.set(entry.id, entry.text.slice(0, MAX_MATERIAL_CHARS));
    }
  }
  const limited = [...items].slice(0, MAX_MATERIAL_PER_COMPANY).map(([id, text]) => ({ id, text }));
  return {
    companyId: inputs.company.id,
    companyName: inputs.company.name,
    items: limited,
    unreviewed: inputs.signals.rows.filter((signal) => signal.unreviewed).map((signal) => `signal:${signal.id}`),
    sources: Object.fromEntries(limited.map(({ id }) => {
      const citation = composed.citations[id];
      const evidenceId = citation?.evidence[0]?.evidenceId;
      return [id, { label: citation?.label ?? id, href: citation?.href ?? (evidenceId ? `/competitive-intelligence/evidence/${evidenceId}` : null) }];
    })),
    gaps,
  };
}

function shapeSwot(output: unknown, material: Array<{ id: string; text: string }>, unreviewed: ReadonlySet<string>) {
  const value = output && typeof output === "object" ? output as Record<string, unknown> : {};
  const shaped = {} as Record<SwotKey, FrameworkLine[]>;
  for (const [key] of SWOT_QUADRANTS) {
    shaped[key] = validateProseGroups({ groups: value[key] }, material).kept.map((line) => ({ ...line, unreviewed: line.citations.some((id) => unreviewed.has(id)) }));
  }
  return shaped;
}

function shapePlacements(output: unknown, companies: FrameworkMaterial[], unreviewed: ReadonlySet<string>) {
  const placements = output && typeof output === "object" && Array.isArray((output as { placements?: unknown }).placements) ? (output as { placements: unknown[] }).placements : [];
  const kept = new Map<string, FrameworkPlacement>();
  for (const raw of placements) {
    const placement = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const company = companies.find((item) => item.companyId === placement.companyId);
    if (!company || kept.has(company.companyId)) continue;
    // A company is placed only on its own material.
    const line = validateProseGroups({ groups: [{ text: placement.text, citations: placement.citations }] }, company.items).kept[0];
    if (!line) continue;
    const clamp = (value: unknown) => Math.round(Math.min(100, Math.max(0, Number(value) || 0)));
    kept.set(company.companyId, { ...line, unreviewed: line.citations.some((id) => unreviewed.has(id)), companyId: company.companyId, companyName: company.companyName, x: clamp(placement.x), y: clamp(placement.y) });
  }
  return [...kept.values()];
}

export async function runFramework(input: {
  template: FrameworkTemplate;
  materials: FrameworkMaterial[];
  axes?: { x: string; y: string };
  router?: AiReasoningRouter;
  id?: () => string;
}): Promise<FrameworkResult> {
  const axes = input.template === "quadrant" ? { x: input.axes?.x.trim() ?? "", y: input.axes?.y.trim() ?? "" } : null;
  if (axes && (!axes.x || !axes.y || axes.x.length > 80 || axes.y.length > 80)) throw new CiValidationError("Name both axes, up to 80 characters each.", "FRAMEWORK_AXES_INVALID", 400);
  const usable = input.materials.filter((item) => item.items.length >= MIN_FRAMEWORK_MATERIAL);
  const thin = input.materials.filter((item) => item.items.length < MIN_FRAMEWORK_MATERIAL);
  const gaps = [
    ...thin.map((item) => `${item.companyName}: left out, only ${item.items.length} usable item${item.items.length === 1 ? "" : "s"} (at least ${MIN_FRAMEWORK_MATERIAL} needed).`),
    ...input.materials.flatMap((item) => item.gaps),
  ];
  const subject = input.materials[0];
  const title = input.template === "swot" ? `SWOT: ${subject?.companyName ?? ""}` : `Two-axis quadrant: ${axes?.x} / ${axes?.y}`;
  const sources = Object.assign({}, ...usable.map((item) => item.sources)) as FrameworkResult["sources"];
  const base = { template: input.template, title, swot: null, placements: [], axes, gaps, sources };
  const ready = input.template === "swot" ? usable.some((item) => item.companyId === subject?.companyId) : usable.length >= 2;
  if (!ready) return { ...base, status: "unresolved", message: input.template === "swot" ? "There isn't enough filed material on this company yet." : "A quadrant needs at least two companies with enough filed material." };
  const material = usable.flatMap((item) => item.items.map((entry) => ({ id: entry.id, text: `${item.companyName}: ${entry.text}` })));
  const unreviewed = new Set(usable.flatMap((item) => item.unreviewed));
  const schema = input.template === "swot" ? swotSchema : quadrantSchema;
  const router = input.router ?? (await import("../ai-routing/service")).getServerAiRouter();
  const shape = (output: unknown) => input.template === "swot"
    ? shapeSwot(output, material, unreviewed)
    : shapePlacements(output, usable, unreviewed);
  const result = await router.execute<Record<string, unknown>, unknown>({
    taskId: (input.id ?? (() => crypto.randomUUID()))(),
    projectId: "pmm-os",
    moduleId: CI_MODULE_ID,
    workflowId: "ci-framework",
    taskKind: "research_synthesis",
    input: {
      template: input.template,
      ...(input.template === "swot" ? { subject: subject.companyName, comparedWith: usable.filter((item) => item.companyId !== subject.companyId).map((item) => item.companyName) } : { axes, companies: usable.map((item) => ({ companyId: item.companyId, name: item.companyName })) }),
      material,
    },
    instructions: [
      "Use only the supplied material. Do not add facts, numbers, names, dates or claims that are not in it.",
      "Every line cites the exact material ids it relies on. Never invent an id. Leave a list empty rather than stretch the material.",
      "What a company says about itself is a claim, not a verified fact: phrase it as what the company says.",
      input.template === "swot"
        ? "Write a SWOT for the subject: up to five short lines per list. Strengths and weaknesses are about the subject; opportunities and threats come from the market and the compared companies."
        : "Place each company on both axes from 0 to 100, using only that company's own material, and give one short line of reasoning. Omit a company if its material doesn't speak to an axis. Positions are comparative judgments, not measurements.",
      "Write in English for a product marketing manager. No hidden reasoning or chain-of-thought.",
    ].join(" "),
    outputFormat: "structured",
    outputSchema: schema,
    qualityTier: "standard",
    expectedOutputTokens: 1_500,
    latencyPreference: "interactive",
    dataSensitivity: "confidential",
    requiresJsonSchema: true,
    maxCostUsd: 0.08,
    maxLatencyMs: 90_000,
    validation: {
      schema,
      requiredFields: [...schema.required],
      customValidator: (output: unknown) => {
        const shaped = shape(output);
        return { passed: Array.isArray(shaped) ? shaped.length > 0 : Object.values(shaped).some((lines) => lines.length > 0), message: "Every line must cite only supplied material ids and state no numbers absent from that material." };
      },
    },
    metadata: { instruction_version: FRAMEWORK_INSTRUCTION_VERSION, template: input.template, company_count: usable.length },
  });
  if (result.status !== "completed" && result.status !== "completed_with_warnings") {
    return { ...base, status: "unresolved", message: result.unresolvedReason ? `I couldn't build this: ${result.unresolvedReason}` : "I couldn't build this from the filed material." };
  }
  const shaped = shape(result.output);
  if (Array.isArray(shaped)) {
    const placed = new Set(shaped.map((placement) => placement.companyId));
    const unplaced = usable.filter((item) => !placed.has(item.companyId)).map((item) => `${item.companyName}: not placed, its material doesn't support a position on these axes.`);
    return { ...base, status: "completed", message: null, placements: shaped, gaps: [...unplaced, ...gaps] };
  }
  const empty = SWOT_QUADRANTS.filter(([key]) => !shaped[key].length).map(([, label]) => `${label}: no supported line in the filed material.`);
  return { ...base, status: "completed", message: null, swot: shaped, gaps: [...empty, ...gaps] };
}
