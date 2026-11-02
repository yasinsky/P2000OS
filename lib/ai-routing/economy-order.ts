import { readWorkspaceSetting, writeWorkspaceSetting } from "../workspace-settings";

/** The order economy tasks try providers in. The free tier goes first; a paid model catches it. */

const ORDER_KEY = "economy_provider_order";
export const ECONOMY_PROVIDERS = ["google", "openai", "anthropic"] as const;
export const ECONOMY_PROVIDER_LABELS: Record<string, string> = { google: "Gemini free tier", openai: "OpenAI", anthropic: "Anthropic" };

export function validEconomyOrder(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.length === ECONOMY_PROVIDERS.length
    && ECONOMY_PROVIDERS.every((provider) => value.includes(provider));
}

export async function readEconomyOrder(db: D1Database): Promise<string[]> {
  const saved = await readWorkspaceSetting<unknown>(db, ORDER_KEY, null);
  return validEconomyOrder(saved) ? saved : [...ECONOMY_PROVIDERS];
}

export function saveEconomyOrder(db: D1Database, order: string[]) {
  return writeWorkspaceSetting(db, ORDER_KEY, order);
}
