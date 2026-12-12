import type {
  ModelProfile,
  ProviderRetentionMode,
  TaskKind,
} from "./contracts";

/** A model kept to economy tasks, however well it would otherwise score. */
export const ECONOMY_ONLY_TAG = "economy-only";

const generativeTaskKinds: TaskKind[] = [
  "classification",
  "extraction",
  "summarization",
  "comparison",
  "ranking",
  "reasoning",
  "generation",
  "translation",
  "verification",
  "research_synthesis",
  "other",
];

type ProfileSeed = {
  providerId: string;
  modelId: string;
  displayName: string;
  kind: "fast" | "balanced" | "reasoning" | "structured" | "embedding";
  enabled?: boolean;
};

export function createModelProfile(seed: ProfileSeed): ModelProfile {
  const isEmbedding = seed.kind === "embedding";
  const isFast = seed.kind === "fast";
  const isReasoning = seed.kind === "reasoning";
  const isStructured = seed.kind === "structured";
  return {
    providerId: seed.providerId,
    modelId: seed.modelId,
    displayName: seed.displayName,
    enabled: seed.enabled ?? true,
    effectiveFrom: "2026-01-01T00:00:00.000Z",
    capabilities: {
      text: !isEmbedding,
      vision: isReasoning,
      embeddings: isEmbedding,
      reranking: false,
      tools: isReasoning,
      supportedTools: isReasoning ? ["web_search"] : [],
      jsonMode: !isEmbedding,
      jsonSchema: isStructured || isReasoning,
      citations: isReasoning,
      longContext: !isFast && !isEmbedding,
    },
    supportedTaskKinds: isEmbedding ? ["embedding"] : generativeTaskKinds,
    contextWindowTokens: isFast ? 32_000 : isEmbedding ? 8_192 : 128_000,
    maxOutputTokens: isFast ? 4_096 : isEmbedding ? 0 : 16_384,
    dataPolicy: {
      allowedSensitivityLevels: ["public", "internal", "confidential"],
    },
    operationalProfile: {
      expectedLatencyMs: isFast ? 700 : isReasoning ? 4_000 : 1_800,
      timeoutMs: isReasoning ? 60_000 : 30_000,
    },
    costProfile: {
      inputUsdPerMillionTokens: isFast ? 0.1 : isReasoning ? 3 : 0.5,
      cachedInputUsdPerMillionTokens: isFast ? 0.02 : isReasoning ? 0.6 : 0.1,
      outputUsdPerMillionTokens: isFast ? 0.4 : isReasoning ? 12 : 2,
    },
    baselineScores: {
      reasoning: isReasoning ? 0.96 : isFast ? 0.55 : 0.78,
      extraction: isStructured ? 0.94 : isFast ? 0.82 : 0.88,
      summarization: isReasoning ? 0.92 : isFast ? 0.72 : 0.88,
      structuredOutput: isStructured ? 0.98 : isReasoning ? 0.92 : 0.82,
      instructionFollowing: isReasoning ? 0.94 : isFast ? 0.72 : 0.86,
      speed: isFast ? 0.98 : isReasoning ? 0.45 : 0.78,
      reliability: isStructured ? 0.94 : isReasoning ? 0.93 : 0.86,
    },
    tags: ["sample-profile", seed.kind],
  };
}

export function createSampleModelProfiles(enabled = false): ModelProfile[] {
  return [
    createModelProfile({
      providerId: "sample",
      modelId: "sample-fast",
      displayName: "Sample Fast Text",
      kind: "fast",
      enabled,
    }),
    createModelProfile({
      providerId: "sample",
      modelId: "sample-balanced",
      displayName: "Sample Balanced General",
      kind: "balanced",
      enabled,
    }),
    createModelProfile({
      providerId: "sample",
      modelId: "sample-reasoning",
      displayName: "Sample Strong Reasoning",
      kind: "reasoning",
      enabled,
    }),
    createModelProfile({
      providerId: "sample",
      modelId: "sample-structured",
      displayName: "Sample Structured Output",
      kind: "structured",
      enabled,
    }),
    createModelProfile({
      providerId: "sample",
      modelId: "sample-embedding",
      displayName: "Sample Embedding",
      kind: "embedding",
      enabled,
    }),
  ];
}

type EnvironmentLike = Record<string, string | undefined>;

const providerRetentionModes = new Set<ProviderRetentionMode>([
  "provider_default",
  "modified_abuse_monitoring",
  "zero_data_retention",
  "contractual",
]);

function configuredConfidentialDataApproval(
  environment: EnvironmentLike,
  prefix: string,
): ModelProfile["dataPolicy"]["confidentialDataApproval"] {
  if (environment[`${prefix}_CONFIDENTIAL_DATA_APPROVED`] !== "true") return undefined;
  const retentionMode = environment[`${prefix}_DATA_RETENTION_MODE`]?.trim();
  const approvalReference = environment[`${prefix}_CONFIDENTIAL_DATA_APPROVAL_REF`]?.trim();
  if (
    !retentionMode
    || !providerRetentionModes.has(retentionMode as ProviderRetentionMode)
    || !approvalReference
  ) {
    return undefined;
  }
  return {
    retentionMode: retentionMode as ProviderRetentionMode,
    approvalReference,
  };
}

function configuredNumber(
  environment: EnvironmentLike,
  name: string,
  fallback?: number,
) {
  const raw = environment[name];
  if (raw == null || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function providerProfile(input: {
  environment: EnvironmentLike;
  providerId: "openai" | "anthropic";
  modelVariable: string;
  defaultModel: string;
  displayName: string;
  defaultContextWindowTokens: number;
  defaultMaxOutputTokens: number;
  defaultInputRate: number;
  defaultCachedInputRate: number;
  defaultOutputRate: number;
  defaultLatencyMs: number;
}) {
  const modelId = input.environment[input.modelVariable] ?? input.defaultModel;
  const prefix = input.providerId.toUpperCase();
  const profile = createModelProfile({
    providerId: input.providerId,
    modelId,
    displayName: input.displayName,
    kind: "reasoning",
  });
  profile.capabilities = {
    ...profile.capabilities,
    vision: false,
    tools: false,
    supportedTools: [],
    citations: false,
    longContext: true,
  };
  profile.contextWindowTokens = configuredNumber(
    input.environment,
    `${prefix}_CONTEXT_WINDOW_TOKENS`,
    input.defaultContextWindowTokens,
  );
  profile.maxOutputTokens = configuredNumber(
    input.environment,
    `${prefix}_MAX_OUTPUT_TOKENS`,
    input.defaultMaxOutputTokens,
  );
  profile.operationalProfile.expectedLatencyMs = configuredNumber(
    input.environment,
    `${prefix}_EXPECTED_LATENCY_MS`,
    input.defaultLatencyMs,
  );
  profile.operationalProfile.timeoutMs = configuredNumber(
    input.environment,
    `${prefix}_TIMEOUT_MS`,
    120_000,
  )!;
  profile.costProfile = {
    inputUsdPerMillionTokens: configuredNumber(
      input.environment,
      `${prefix}_INPUT_USD_PER_MILLION`,
      modelId === input.defaultModel ? input.defaultInputRate : undefined,
    ),
    cachedInputUsdPerMillionTokens: configuredNumber(
      input.environment,
      `${prefix}_CACHED_INPUT_USD_PER_MILLION`,
      modelId === input.defaultModel ? input.defaultCachedInputRate : undefined,
    ),
    outputUsdPerMillionTokens: configuredNumber(
      input.environment,
      `${prefix}_OUTPUT_USD_PER_MILLION`,
      modelId === input.defaultModel ? input.defaultOutputRate : undefined,
    ),
  };
  profile.dataPolicy = {
    ...profile.dataPolicy,
    region: input.environment[`${prefix}_DATA_REGION`]?.trim() || undefined,
    confidentialDataApproval: configuredConfidentialDataApproval(
      input.environment,
      prefix,
    ),
  };
  profile.tags = ["production-provider", input.providerId, "reasoning"];
  return profile;
}

export function createProviderModelProfiles(
  environment: EnvironmentLike = process.env,
): ModelProfile[] {
  const profiles: ModelProfile[] = [];
  if (environment.OPENAI_API_KEY) {
    profiles.push(
      providerProfile({
        environment,
        providerId: "openai",
        modelVariable: "OPENAI_MODEL",
        defaultModel: "gpt-6.1-terra",
        displayName: "OpenAI GPT-6.1 Terra",
        defaultContextWindowTokens: 1_050_000,
        defaultMaxOutputTokens: 128_000,
        defaultInputRate: 1,
        defaultCachedInputRate: 0.05,
        defaultOutputRate: 5,
        defaultLatencyMs: 2_500,
      }),
    );
    if (environment.OPENAI_EMBEDDING_MODEL) {
      const embedding = createModelProfile({
        providerId: "openai",
        modelId: environment.OPENAI_EMBEDDING_MODEL,
        displayName: "OpenAI Embedding",
        kind: "embedding",
      });
      embedding.contextWindowTokens = configuredNumber(environment, "OPENAI_EMBEDDING_CONTEXT_WINDOW_TOKENS", 8_192);
      embedding.operationalProfile.timeoutMs = configuredNumber(environment, "OPENAI_EMBEDDING_TIMEOUT_MS", 30_000)!;
      embedding.costProfile = {
        inputUsdPerMillionTokens: configuredNumber(environment, "OPENAI_EMBEDDING_INPUT_USD_PER_MILLION"),
      };
      embedding.dataPolicy = {
        ...embedding.dataPolicy,
        region: environment.OPENAI_DATA_REGION?.trim() || undefined,
        confidentialDataApproval: configuredConfidentialDataApproval(environment, "OPENAI"),
      };
      embedding.tags = ["production-provider", "openai", "embedding"];
      profiles.push(embedding);
    }
  }
  if (environment.ANTHROPIC_API_KEY) {
    profiles.push(
      providerProfile({
        environment,
        providerId: "anthropic",
        modelVariable: "ANTHROPIC_MODEL",
        defaultModel: "claude-sonnet-5-5",
        displayName: "Anthropic Claude Sonnet 5.5",
        defaultContextWindowTokens: 1_000_000,
        defaultMaxOutputTokens: 128_000,
        defaultInputRate: 2,
        defaultCachedInputRate: 0.1,
        defaultOutputRate: 10,
        defaultLatencyMs: 4_000,
      }),
    );
  }
  if (environment.GEMINI_API_KEY) {
    const gemini = createModelProfile({
      providerId: "google",
      modelId: environment.GEMINI_MODEL ?? "gemini-3.1-flash-lite",
      displayName: "Gemini Flash-Lite (free tier)",
      kind: "structured",
    });
    gemini.supportedTaskKinds = ["extraction", "classification"];
    gemini.contextWindowTokens = 1_000_000;
    gemini.maxOutputTokens = 8_192;
    gemini.costProfile = { inputUsdPerMillionTokens: 0, cachedInputUsdPerMillionTokens: 0, outputUsdPerMillionTokens: 0 };
    // Google may use free-tier inputs to improve its products: public evidence only, whatever else changes.
    gemini.dataPolicy = { allowedSensitivityLevels: ["public"] };
    gemini.tags = ["production-provider", "google", ECONOMY_ONLY_TAG];
    profiles.push(gemini);
  }
  return profiles;
}

export function deduplicateModelProfiles(profiles: ModelProfile[]) {
  const unique = new Map<string, ModelProfile>();
  for (const profile of profiles) {
    unique.set(`${profile.providerId}/${profile.modelId}`, profile);
  }
  return [...unique.values()];
}

export function createConfiguredModelProfiles(
  environment: EnvironmentLike = process.env,
): ModelProfile[] {
  const definitions: Array<{
    prefix: string;
    kind: ProfileSeed["kind"];
    displayName: string;
  }> = [
    { prefix: "FAST", kind: "fast", displayName: "Fast Text" },
    { prefix: "BALANCED", kind: "balanced", displayName: "Balanced General" },
    { prefix: "REASONING", kind: "reasoning", displayName: "Strong Reasoning" },
    { prefix: "STRUCTURED", kind: "structured", displayName: "Structured Output" },
    { prefix: "EMBEDDING", kind: "embedding", displayName: "Embedding" },
  ];

  return definitions.flatMap(({ prefix, kind, displayName }) => {
    const providerId = environment[`AI_ROUTER_${prefix}_PROVIDER`];
    const modelId = environment[`AI_ROUTER_${prefix}_MODEL`];
    if (!providerId || !modelId) return [];
    const profile = createModelProfile({ providerId, modelId, displayName, kind });
    const optionalNumber = (suffix: string) => {
      const raw = environment[`AI_ROUTER_${prefix}_${suffix}`];
      if (raw == null || raw.trim() === "") return undefined;
      const value = Number(raw);
      return Number.isFinite(value) && value >= 0 ? value : undefined;
    };
    profile.costProfile = {
      inputUsdPerMillionTokens: optionalNumber("INPUT_USD_PER_MILLION"),
      cachedInputUsdPerMillionTokens: optionalNumber("CACHED_INPUT_USD_PER_MILLION"),
      outputUsdPerMillionTokens: optionalNumber("OUTPUT_USD_PER_MILLION"),
      fixedRequestCostUsd: optionalNumber("FIXED_REQUEST_COST_USD"),
    };
    profile.operationalProfile.expectedLatencyMs =
      optionalNumber("EXPECTED_LATENCY_MS") ?? profile.operationalProfile.expectedLatencyMs;
    profile.contextWindowTokens =
      optionalNumber("CONTEXT_WINDOW_TOKENS") ?? profile.contextWindowTokens;
    profile.maxOutputTokens =
      optionalNumber("MAX_OUTPUT_TOKENS") ?? profile.maxOutputTokens;
    profile.dataPolicy = {
      ...profile.dataPolicy,
      region: environment[`AI_ROUTER_${prefix}_DATA_REGION`]?.trim() || undefined,
      confidentialDataApproval: configuredConfidentialDataApproval(
        environment,
        `AI_ROUTER_${prefix}`,
      ),
    };
    return [profile];
  });
}

export interface ModelRegistry {
  listEffective(at: Date): ModelProfile[];
  get(providerId: string, modelId: string): ModelProfile | undefined;
}

export class StaticModelRegistry implements ModelRegistry {
  constructor(private readonly profiles: ModelProfile[]) {}

  listEffective(at: Date): ModelProfile[] {
    const timestamp = at.getTime();
    return this.profiles.filter((profile) => {
      const from = Date.parse(profile.effectiveFrom);
      const to = profile.effectiveTo ? Date.parse(profile.effectiveTo) : Number.POSITIVE_INFINITY;
      return Number.isFinite(from) && from <= timestamp && timestamp < to;
    });
  }

  get(providerId: string, modelId: string) {
    return this.profiles.find(
      (profile) => profile.providerId === providerId && profile.modelId === modelId,
    );
  }
}
