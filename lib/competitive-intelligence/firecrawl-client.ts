import { Firecrawl } from "firecrawl";

/**
 * The SDK sends its HTTP request inside `for (attempt = 0; attempt < maxRetries; ...)`, so
 * `maxRetries: 0` means no attempt at all: every call throws "Unexpected HTTP client error"
 * without contacting Firecrawl. It only retries a 502, so 1 means "one attempt, no extra
 * retries"; our own renderer already retries 5xx. Never set this to 0.
 */
export const FIRECRAWL_SDK_MAX_RETRIES = 1;

export function createFirecrawlSdkClient(options: { apiKey: string; timeoutMs: number; apiUrl?: string }) {
  return new Firecrawl({
    apiKey: options.apiKey,
    timeoutMs: options.timeoutMs,
    maxRetries: FIRECRAWL_SDK_MAX_RETRIES,
    ...(options.apiUrl ? { apiUrl: options.apiUrl } : {}),
  });
}
