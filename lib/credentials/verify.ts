import type { CredentialProvider } from "./catalog";

/** One cheap, read-only call per provider that proves the key is accepted. Never sends user content. */
const CHECKS: Record<CredentialProvider, (key: string) => { url: string; init?: RequestInit }> = {
  openai: (key) => ({ url: "https://api.openai.com/v1/models", init: { headers: { authorization: `Bearer ${key}` } } }),
  anthropic: (key) => ({ url: "https://api.anthropic.com/v1/models", init: { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } } }),
  google: (key) => ({ url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", init: { headers: { "x-goog-api-key": key } } }),
  firecrawl: (key) => ({ url: "https://api.firecrawl.dev/v2/team/credit-usage", init: { headers: { authorization: `Bearer ${key}` } } }),
  tavily: (key) => ({ url: "https://api.tavily.com/usage", init: { headers: { authorization: `Bearer ${key}` } } }),
  browserless: (key) => ({ url: `https://production-sfo.browserless.io/config?token=${encodeURIComponent(key)}` }),
};

export type VerifyResult = "valid" | "invalid" | "unreachable";

export async function verifyKey(provider: CredentialProvider, key: string, fetcher: typeof fetch = fetch): Promise<VerifyResult> {
  const { url, init } = CHECKS[provider](key);
  try {
    const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(8000) });
    if (response.ok) return "valid";
    return response.status === 401 || response.status === 403 ? "invalid" : "unreachable";
  } catch {
    return "unreachable";
  }
}
