import { withMonthlyCap } from "../monthly-cap";
import { readEconomyOrder } from "./economy-order";
import { waitUntil } from "cloudflare:workers";
import { currentWorkspace, perWorkspace, workspaceDb } from "../workspace/server";
import { AnthropicProviderAdapter } from "../ai-providers/anthropic-provider";
import { GeminiProviderAdapter } from "../ai-providers/gemini-provider";
import { DeterministicMockProvider } from "../ai-providers/mock-provider";
import { OpenAiProviderAdapter } from "../ai-providers/openai-provider";
import { ProviderAdapterRegistry } from "../ai-providers/registry";
import {
  NoopRoutingTelemetry,
  type AiRoutingTelemetry,
} from "../ai-telemetry/cost-lab-adapter";
import { D1RoutingTelemetry } from "../ai-telemetry/d1-usage-telemetry";
import {
  createLangfuseAiTaskTracer,
  langfuseConfigFromEnv,
} from "../ai-telemetry/langfuse-tracer";
import { D1RoutingRepository } from "./d1-repository";
import {
  createConfiguredModelProfiles,
  createProviderModelProfiles,
  createSampleModelProfiles,
  deduplicateModelProfiles,
  StaticModelRegistry,
  type ModelRegistry,
} from "./model-registry";
import { ModulePolicyRegistry } from "./module-policy-registry";
import { ProviderHealthMonitor } from "./provider-health";
import type { RoutingRepository } from "./repository";
import { SharedAiReasoningRouter } from "./router";
import { routingPolicyV1, type RoutingPolicy } from "./routing-policy";
import { ModelConcurrencyManager } from "./concurrency-manager";
import {
  AiQuotaAdvisor,
  D1AiQuotaAdvisorRepository,
  type QuotaChecker,
} from "./quota-advisor";

export function createAiReasoningRouter(options: {
  models: ModelRegistry;
  adapters: ProviderAdapterRegistry;
  repository: RoutingRepository;
  telemetry?: AiRoutingTelemetry;
  policy?: RoutingPolicy;
  modulePolicies?: ModulePolicyRegistry;
  healthMonitor?: ProviderHealthMonitor;
  concurrency?: ModelConcurrencyManager;
  quotaAdvisor?: QuotaChecker;
}) {
  const healthMonitor = options.healthMonitor;
  return new SharedAiReasoningRouter({
    policy: options.policy ?? routingPolicyV1,
    models: options.models,
    modulePolicies: options.modulePolicies ?? new ModulePolicyRegistry(),
    adapters: options.adapters,
    repository: options.repository,
    telemetry: options.telemetry ?? new NoopRoutingTelemetry(),
    providerHealth: healthMonitor?.values,
    providerHealthMonitor: healthMonitor,
    concurrency: options.concurrency,
    quotaAdvisor: options.quotaAdvisor,
  });
}

interface ServerRouterComponents {
  modelCount: number;
  adapterRegistry: ProviderAdapterRegistry;
  healthMonitor: ProviderHealthMonitor;
  concurrency: ModelConcurrencyManager;
}

// One router per workspace: each holds that workspace's database, health and (later) keys.
const serverRouters = new Map<string, { router: SharedAiReasoningRouter; components: ServerRouterComponents }>();
const serverQuotaAdvisors = new Map<string, AiQuotaAdvisor>();

export function getServerAiRouter() {
  const cached = serverRouters.get(currentWorkspace().id);
  if (cached) return cached.router;
  const mockEnabled = process.env.AI_ROUTER_ENABLE_MOCK_PROVIDER === "true";
  const profiles = deduplicateModelProfiles([
    ...createProviderModelProfiles(),
    ...createConfiguredModelProfiles(),
    ...(mockEnabled ? createSampleModelProfiles(true) : []),
  ]);
  const adapters = new ProviderAdapterRegistry();
  const healthMonitor = new ProviderHealthMonitor();
  const concurrency = new ModelConcurrencyManager();
  if (process.env.OPENAI_API_KEY) {
    adapters.register(
      new OpenAiProviderAdapter({
        apiKey: process.env.OPENAI_API_KEY,
        baseUrl: process.env.OPENAI_BASE_URL,
        organization: process.env.OPENAI_ORGANIZATION,
        project: process.env.OPENAI_PROJECT,
        healthCheckModel: process.env.OPENAI_MODEL,
      }),
    );
  }
  if (process.env.ANTHROPIC_API_KEY) {
    adapters.register(
      new AnthropicProviderAdapter({
        apiKey: process.env.ANTHROPIC_API_KEY,
        baseUrl: process.env.ANTHROPIC_BASE_URL,
        apiVersion: process.env.ANTHROPIC_API_VERSION,
        healthCheckModel: process.env.ANTHROPIC_MODEL,
      }),
    );
  }
  if (process.env.GEMINI_API_KEY) {
    adapters.register(new GeminiProviderAdapter({ apiKey: process.env.GEMINI_API_KEY, baseUrl: process.env.GEMINI_BASE_URL }));
  }
  if (mockEnabled) adapters.register(new DeterministicMockProvider("sample"));
  const telemetry = new D1RoutingTelemetry(workspaceDb());
  const langfuseConfig = langfuseConfigFromEnv(process.env, waitUntil);
  const router = new SharedAiReasoningRouter({
    policy: routingPolicyV1,
    models: new StaticModelRegistry(profiles),
    modulePolicies: new ModulePolicyRegistry(),
    adapters,
    repository: new D1RoutingRepository(workspaceDb()),
    telemetry,
    tracer: langfuseConfig ? createLangfuseAiTaskTracer(langfuseConfig) : undefined,
    providerHealth: healthMonitor.values,
    providerHealthMonitor: healthMonitor,
    concurrency,
    quotaAdvisor: withMonthlyCap(workspaceDb(), getServerAiQuotaAdvisor()),
    economyOrder: () => readEconomyOrder(workspaceDb()),
  });
  serverRouters.set(currentWorkspace().id, {
    router,
    components: { modelCount: profiles.length, adapterRegistry: adapters, healthMonitor, concurrency },
  });
  return router;
}

export function getServerAiQuotaAdvisor() {
  return perWorkspace(
    serverQuotaAdvisors,
    () => new AiQuotaAdvisor(new D1AiQuotaAdvisorRepository(workspaceDb()), routingPolicyV1.absoluteMaxCostUsd),
  );
}

export async function getAiRouterHealth() {
  try {
    getServerAiRouter();
    const components = serverRouters.get(currentWorkspace().id)!.components;
    const providerChecks = await Promise.all(
      components.adapterRegistry.listProviderIds().map(async (providerId) => {
        const adapter = components.adapterRegistry.get(providerId);
        if (!adapter?.healthCheck) return [providerId, { status: "unknown" }] as const;
        try {
          return [providerId, await adapter.healthCheck()] as const;
        } catch {
          return [providerId, { status: "unavailable" }] as const;
        }
      }),
    );
    const status =
      components.modelCount > 0 && components.adapterRegistry.listProviderIds().length > 0
        ? providerChecks.some(([, check]) => check.status === "unavailable")
          ? "degraded"
          : "operational"
        : "degraded";
    return {
      status,
      policy_version: routingPolicyV1.version,
      configured_models: components.modelCount,
      registered_adapters: components.adapterRegistry.listProviderIds(),
      providers: Object.fromEntries(providerChecks),
      recent_routing_health: Object.fromEntries(components.healthMonitor.values),
      note:
        status === "degraded" && components.modelCount === 0
          ? "No AI router model profiles are configured."
          : undefined,
    };
  } catch (error) {
    return {
      status: "degraded",
      policy_version: routingPolicyV1.version,
      configured_models: 0,
      registered_adapters: [],
      providers: {},
      note: error instanceof Error ? error.message : "Router health check failed",
    };
  }
}

export function resetServerAiRouterForTests() {
  serverRouters.clear();
  serverQuotaAdvisors.clear();
}
