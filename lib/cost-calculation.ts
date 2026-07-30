import type { RateDefinition } from "./types";

export type NormalizedUsage = {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  toolCalls?: number;
  pageCount?: number;
  searchCount?: number;
  creditCount?: number;
  browserMinutes?: number;
};

export type CostComponent = {
  type: string;
  quantity: number;
  unit: string;
  rate: number;
  currency: string;
  cost: number;
};

const MICROS_PER_USD = 1_000_000n;
const RATE_SCALE = 1_000_000n;

function toScaled(value: number): bigint {
  return BigInt(Math.round(value * Number(RATE_SCALE)));
}

function fromMicros(value: bigint): number {
  return Number(value) / Number(MICROS_PER_USD);
}

function tokenCostMicros(quantity: number, ratePerMillion: number): bigint {
  return (BigInt(quantity) * toScaled(ratePerMillion) + 500_000n) / 1_000_000n;
}

function fixedCostMicros(quantity: number, unitRate: number): bigint {
  return (toScaled(quantity) * toScaled(unitRate) + RATE_SCALE / 2n) / RATE_SCALE;
}

export function calculateCost(
  usage: NormalizedUsage,
  rate: RateDefinition | null,
  exchangeRate: number | null,
) {
  if (!rate) {
    return {
      components: [] as CostComponent[],
      totalUsd: null,
      totalSek: null,
      totalUsdMicros: null,
      totalSekMicros: null,
      exchangeRate,
      formula: "No matching rate version was found. Cost is unresolved.",
      warnings: ["Missing rate definition"],
      status: "unresolved" as const,
    };
  }

  const specs: Array<[string, number, string, number, "token" | "fixed", string?]> = [
    ["input tokens", usage.inputTokens ?? 0, "million tokens", rate.inputRate, "token"],
    ["cached input tokens", usage.cachedInputTokens ?? 0, "million tokens", rate.cachedInputRate, "token"],
    ["output tokens", usage.outputTokens ?? 0, "million tokens", rate.outputRate, "token"],
    ["reasoning tokens", usage.reasoningTokens ?? 0, "million tokens", rate.reasoningRate, "token"],
    ["tool calls", usage.toolCalls ?? 0, "request", rate.unitRate, "fixed", "per request"],
    ["pages", usage.pageCount ?? 0, "page", rate.unitRate, "fixed", "per page"],
    ["searches", usage.searchCount ?? 0, "search", rate.unitRate, "fixed", "per search"],
    ["credits", usage.creditCount ?? 0, "credit", rate.unitRate, "fixed", "per credit"],
    ["browser minutes", usage.browserMinutes ?? 0, "browser minute", rate.unitRate, "fixed", "per browser minute"],
  ];

  let totalMicros = 0n;
  const components = specs.flatMap(([type, quantity, unit, unitRate, mode, billingUnit]) => {
    if (mode === "fixed" && rate.billingUnit.toLowerCase() !== billingUnit) return [];
    if (!quantity || !unitRate) return [];
    const micros = mode === "token" ? tokenCostMicros(quantity, unitRate) : fixedCostMicros(quantity, unitRate);
    totalMicros += micros;
    return [{ type, quantity, unit, rate: unitRate, currency: rate.currency, cost: fromMicros(micros) }];
  });

  const warnings: string[] = [];
  let totalSekMicros: bigint | null = null;
  if (exchangeRate == null) {
    warnings.push("SEK conversion unavailable");
  } else {
    totalSekMicros = (totalMicros * toScaled(exchangeRate) + RATE_SCALE / 2n) / RATE_SCALE;
  }

  const formula = components.length
    ? components.map((component) => `${component.quantity.toLocaleString()} ${component.type} ÷ ${component.unit === "million tokens" ? "1,000,000" : "1"} × $${component.rate}`).join(" + ")
    : "No billable units were present in the event.";

  return {
    components,
    totalUsd: fromMicros(totalMicros),
    totalSek: totalSekMicros == null ? null : fromMicros(totalSekMicros),
    totalUsdMicros: Number(totalMicros),
    totalSekMicros: totalSekMicros == null ? null : Number(totalSekMicros),
    exchangeRate,
    formula,
    warnings,
    status: "estimated" as const,
  };
}
