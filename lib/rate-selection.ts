import type { RateDefinition } from "./types";

export function selectRateVersion(rates: RateDefinition[], provider: string, model: string, timestamp: string) {
  const eventTime = new Date(timestamp).getTime();
  return rates
    .filter((rate) => rate.provider === provider && rate.model === model)
    .filter((rate) => new Date(rate.effectiveFrom).getTime() <= eventTime)
    .filter((rate) => !rate.effectiveTo || new Date(rate.effectiveTo).getTime() > eventTime)
    .sort((a, b) => new Date(b.effectiveFrom).getTime() - new Date(a.effectiveFrom).getTime())[0] ?? null;
}
