import type { AiReasoningRouter } from "../ai-routing/router";
import { sha256 } from "./content";
import type { CompanySearchDiscoverer } from "./search-discovery";
import type { EvidenceInsert } from "./repository";
import { evidenceIdOf, type Statement } from "../statements";
import { CI_MODULE_ID, type CiCompany, type CiGovernanceUpdate } from "./types";

// "Regulator highlights": a chat about one regulator that answers only from what has been
// collected about it. When the collected data cannot answer, it says so and asks before
// searching the regulator's own channels; it never answers from model memory.

export const MAX_REGULATOR_STATEMENTS = 120;
export const MAX_REGULATOR_QUESTION_CHARS = 500;
export const REGULATOR_CHAT_INSTRUCTION_VERSION = "ci-regulator-highlights-v1";

const outputSchema = {
  type: "object",
  required: ["answer", "citations", "sufficient"],
  additionalProperties: false,
  properties: {
    answer: { type: "string", minLength: 1, maxLength: 2_000 },
    citations: { type: "array", maxItems: 12, items: { type: "string", maxLength: 120 } },
    sufficient: { type: "boolean" },
  },
} as const;

type ChatOutput = { answer: string; citations: string[]; sufficient: boolean };

export type RegulatorAnswer = {
  status: "completed" | "needs_search" | "unresolved";
  answer: string;
  citations: string[];
  taskId: string | null;
};

export function validateRegulatorOutput(value: unknown, allowedIds: Set<string>): ChatOutput | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.answer !== "string" || !candidate.answer.trim() || typeof candidate.sufficient !== "boolean") return null;
  if (!Array.isArray(candidate.citations) || candidate.citations.some((id) => typeof id !== "string" || !allowedIds.has(id))) return null;
  return { answer: candidate.answer.trim(), citations: [...new Set(candidate.citations as string[])], sufficient: candidate.sufficient };
}

const SEARCH_TITLE_PREFIX = "Official-channel search: ";

/** Update lists read better by what was found than by the question that found it. Evidence stays unchanged. */
export function regulatorUpdateTitle(title: string, opening: string | null | undefined): string {
  if (!title.startsWith(SEARCH_TITLE_PREFIX)) return title;
  const line = (opening ?? "").split("\n").map((item) => item.replace(/^[#>*\s-]+/, "").replace(/\*\*/g, "").trim()).find(Boolean);
  if (!line) return title.slice(SEARCH_TITLE_PREFIX.length);
  const sentence = line.split(/(?<=[.!?])\s/)[0];
  return sentence.length > 120 ? `${sentence.slice(0, 117).trimEnd()}…` : sentence;
}

/** Official channels only: the regulator's website, its data sources and its recognised update locations. */
export function allowedSearchDomains(company: Pick<CiCompany, "websiteUrl" | "dataSources" | "updateSources">): string[] {
  const urls = [company.websiteUrl, ...company.dataSources.map((source) => source.url), ...company.updateSources.map((source) => source.url)];
  const hosts = new Set<string>();
  for (const url of urls) {
    if (!url) continue;
    try {
      hosts.add(new URL(url).hostname.toLowerCase().replace(/^www\./, ""));
    } catch {
      continue;
    }
  }
  return [...hosts].slice(0, 20);
}

export async function answerRegulatorQuestion(
  question: string,
  context: { regulatorName: string; statements: Statement[]; updates: CiGovernanceUpdate[]; today: string },
  dependencies: { router?: AiReasoningRouter; id?: () => string } = {},
): Promise<RegulatorAnswer> {
  const scoped = context.statements.slice(0, MAX_REGULATOR_STATEMENTS);
  if (!scoped.length) {
    return {
      status: "needs_search",
      answer: `Nothing has been collected from ${context.regulatorName} yet, so I can't answer this from your data.`,
      citations: [],
      taskId: null,
    };
  }
  const router = dependencies.router ?? (await import("../ai-routing/service")).getServerAiRouter();
  const taskId = (dependencies.id ?? (() => crypto.randomUUID()))();
  const allowed = new Set(scoped.map((statement) => statement.id));
  const updateByEvidence = new Map(context.updates.map((update) => [update.evidenceId, update]));
  const result = await router.execute<Record<string, unknown>, ChatOutput>({
    taskId,
    projectId: "pmm-os",
    moduleId: CI_MODULE_ID,
    workflowId: "ci-regulator-highlights",
    taskKind: "reasoning",
    input: {
      today: context.today,
      regulator: context.regulatorName,
      question,
      statements: scoped.map((statement) => {
        const update = updateByEvidence.get(evidenceIdOf(statement.id) ?? "");
        return {
          id: statement.id,
          source: statement.sourceTitle,
          published: update?.publishedAt ?? null,
          effective: update?.effectiveDate ?? null,
          jurisdiction: update?.jurisdiction ?? null,
          applies_to: update?.applicability ?? null,
          text: statement.text,
        };
      }),
    },
    instructions: [
      `Answer the question strictly from the supplied statements about the regulator ${context.regulatorName}.`,
      "Use the published and effective dates and today's date to apply any time window in the question; use jurisdiction and applies_to for questions about a country or customer group.",
      "Set sufficient to false when the statements do not contain enough to answer the question; then say plainly what is missing. Never guess or use outside knowledge.",
      "List the ids of the statements you relied on in citations; use only ids that were supplied.",
      "Be concise and write for a product marketing manager. Return concise user-facing reasoning, never hidden chain-of-thought.",
    ].join(" "),
    outputFormat: "structured",
    outputSchema,
    qualityTier: "standard",
    latencyPreference: "interactive",
    dataSensitivity: "confidential",
    expectedOutputTokens: 700,
    requiresJsonSchema: true,
    maxCostUsd: 0.05,
    maxLatencyMs: 45_000,
    validation: {
      schema: outputSchema,
      requiredFields: ["answer", "citations", "sufficient"],
      requireNonEmpty: true,
      customValidator: (output: unknown) => ({
        passed: validateRegulatorOutput(output, allowed) !== null,
        message: "Citations must be ids of the supplied statements.",
      }),
    },
    metadata: { instruction_version: REGULATOR_CHAT_INSTRUCTION_VERSION, statement_count: scoped.length },
  });
  const parsed = result.status === "completed" || result.status === "completed_with_warnings"
    ? validateRegulatorOutput(result.output, allowed)
    : null;
  if (!parsed) {
    return {
      status: "unresolved",
      answer: result.unresolvedReason ? `I couldn't answer this: ${result.unresolvedReason}` : "I couldn't answer this from the collected data.",
      citations: [],
      taskId: result.taskId,
    };
  }
  if (!parsed.sufficient) return { status: "needs_search", answer: parsed.answer, citations: parsed.citations, taskId: result.taskId };
  return { status: "completed", answer: parsed.answer, citations: parsed.citations, taskId: result.taskId };
}

export type OfficialSearchAnswer = {
  status: "completed" | "unresolved";
  answer: string;
  sources: { url: string; title: string }[];
  evidenceId: string | null;
};

/**
 * Runs a search limited to the regulator's official channels, keeps the cited report as secondary
 * evidence (so it can be reviewed later) and returns it with its sources.
 */
export async function searchOfficialChannels(
  question: string,
  company: Pick<CiCompany, "id" | "name" | "websiteUrl" | "dataSources" | "updateSources">,
  dependencies: {
    discover: CompanySearchDiscoverer;
    insertEvidence: (input: EvidenceInsert) => Promise<void>;
    now?: () => Date;
    id?: () => string;
  },
): Promise<OfficialSearchAnswer> {
  const domains = allowedSearchDomains(company);
  if (!company.websiteUrl || !domains.length) {
    return { status: "unresolved", answer: "This regulator has no website or data source to search. Add one under Data sources first.", sources: [], evidenceId: null };
  }
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const now = (dependencies.now ?? (() => new Date()))().toISOString();
  let discovery;
  try {
    discovery = await dependencies.discover({
      companyName: company.name,
      websiteUrl: company.websiteUrl,
      topics: [question],
      allowedDomains: domains,
      telemetryContext: { scanId: `regulator-chat-${id()}`, traceId: id(), externalEventId: id() },
    });
  } catch {
    return { status: "unresolved", answer: `A search of ${company.name}'s official channels could not be completed right now. Nothing was stored.`, sources: [], evidenceId: null };
  }
  const originalHash = await sha256(discovery.reportText);
  const evidenceId = id();
  await dependencies.insertEvidence({
    id: evidenceId,
    companyId: company.id,
    sourceId: null,
    versionNumber: 1,
    previousEvidenceId: null,
    duplicateOfId: null,
    originalUrl: null,
    canonicalUrl: null,
    title: `${SEARCH_TITLE_PREFIX}${question.slice(0, 120)}`,
    author: null,
    language: null,
    mediaType: "application/vnd.pmm-os.search-grounded+text",
    publishedAt: null,
    retrievedAt: now,
    originalContent: discovery.reportText,
    normalizedContent: discovery.reportText,
    originalHash,
    normalizedHash: originalHash,
    metadata: {
      acquisition: "search_grounded_discovery",
      evidence_tier: "secondary",
      direct_source_capture: false,
      provider_id: discovery.providerId,
      model_id: discovery.modelId,
      queries: discovery.queries,
      citations: discovery.citations,
      allowed_domains: domains,
      asked_in: "regulator_highlights",
    },
  });
  return { status: "completed", answer: discovery.reportText, sources: discovery.citations, evidenceId };
}
