/**
 * Turns a failure code or raw reason into what a person can do about it: a plain
 * explanation plus one link to the place in the app where it gets fixed. Pure, so
 * server pages, client buttons and tests share one set of words.
 */

export type ProblemFix = { label: string; href: string };
export type ProblemHint = { message: string; fix?: ProblemFix };

export const AI_KEYS_FIX: ProblemFix = { label: "Connect an AI key", href: "/settings?tab=keys" };
export const PAGE_KEYS_FIX: ProblemFix = { label: "Connect a page-fetching key", href: "/settings?tab=keys" };
export const MODELS_FIX: ProblemFix = { label: "Check models & routing", href: "/settings?tab=models" };

/** Codes the API returns (`code` / `failureCode`) and the sentence people should read instead. */
const BY_CODE: Record<string, ProblemHint> = {
  NO_ELIGIBLE_MODEL: {
    message: "No AI model is available to run this. Connect at least one AI key (Gemini has a free tier), then retry.",
    fix: AI_KEYS_FIX,
  },
  PROVIDER_UNAVAILABLE: {
    message: "No AI attempt produced a usable answer. The provider may have been unreachable or over its limits, or no key is connected. Retry; if it repeats, check keys and models.",
    fix: AI_KEYS_FIX,
  },
  PROVIDER_AUTH_ERROR: {
    message: "The AI provider rejected the connected key. Replace it with a fresh one, then retry.",
    fix: AI_KEYS_FIX,
  },
  PROVIDER_RATE_LIMIT: {
    message: "The AI provider's rate limit was hit (common on free tiers). Wait a minute and retry, or add a second provider.",
    fix: AI_KEYS_FIX,
  },
  PROVIDER_TIMEOUT: { message: "The AI provider timed out. Retry in a moment." },
  PROVIDER_REQUEST_REJECTED: {
    message: "The AI provider refused the request. Retry; if it repeats, try another model in routing.",
    fix: MODELS_FIX,
  },
  OUTPUT_PARSE_FAILED: { message: "The AI answer could not be read. Retry; it usually works the second time." },
  OUTPUT_SCHEMA_FAILED: {
    message: "The AI answered, but not in the structure the app needs, so nothing was saved. This is not a key problem. Retry; if it repeats, try another model in routing.",
    fix: MODELS_FIX,
  },
  OUTPUT_QUALITY_FAILED: { message: "The AI answer did not pass quality checks. Retry, or try another model in routing.", fix: MODELS_FIX },
  RETRY_LIMIT_REACHED: {
    message: "The AI tried this several times and every answer was unusable (cut off or in the wrong shape). Your key works. Retrying later usually succeeds; if it keeps failing, switch to a stronger model in routing.",
    fix: MODELS_FIX,
  },
  WORKER_SUBREQUEST_LIMIT: { message: "This text was too large to analyse in one go. Retry; if it repeats, split the document into smaller parts." },
  SOURCE_FETCH_FAILED: { message: "The source could not be reached; the site may be down or offline. Nothing was saved and earlier evidence is unchanged. Capture again in a few minutes." },
  SOURCE_TIMEOUT: { message: "The source took too long to answer. Nothing was saved and earlier evidence is unchanged. Capture again in a few minutes." },
  SOURCE_HTTP_ERROR: {
    message: "The site refused the request or is limiting automated access. Nothing was saved and earlier evidence is unchanged. Capture again later, or add the document by upload.",
    fix: { label: "Add a document instead", href: "/competitive-intelligence/evidence#capture" },
  },
  AUTHENTICATION_REQUIRED: {
    message: "The site blocks automated access or needs a login. Connect a page-fetching service (Firecrawl or Browserless) and retry, or add the document by upload instead.",
    fix: PAGE_KEYS_FIX,
  },
};

/** Raw reasons that reach the browser without a code (older records, toasts). */
const BY_TEXT: Array<[RegExp, string]> = [
  [/no provider attempt produced/i, "PROVIDER_UNAVAILABLE"],
  [/no eligible model/i, "NO_ELIGIBLE_MODEL"],
  [/authentication or authorization failed/i, "PROVIDER_AUTH_ERROR"],
  [/rate limit/i, "PROVIDER_RATE_LIMIT"],
  [/timed out/i, "PROVIDER_TIMEOUT"],
  [/requires authentication or blocks access/i, "AUTHENTICATION_REQUIRED"],
  [/could not be parsed|invalid json/i, "OUTPUT_PARSE_FAILED"],
  [/did not satisfy the required schema/i, "OUTPUT_SCHEMA_FAILED"],
  [/incomplete output/i, "OUTPUT_SCHEMA_FAILED"],
  [/quality validation/i, "OUTPUT_QUALITY_FAILED"],
  [/retry policy was exhausted|retry limit/i, "RETRY_LIMIT_REACHED"],
];

export const BUDGETS_FIX: ProblemFix = { label: "Check budgets & quotas", href: "/settings?tab=budgets" };

export function explainProblem(input: { code?: string | null; message?: string | null }): ProblemHint | null {
  const message = input.message ?? "";
  // The router names the actual cause; keep its words and point at the setting that controls it.
  if (/^(Connected AI models can't run this|No AI key is connected)/.test(message)) {
    if (/^No AI key/.test(message)) return { message, fix: AI_KEYS_FIX };
    return { message, fix: /budget|quota/.test(message) ? BUDGETS_FIX : /approved|content/.test(message) ? { label: "Connect a model approved for private content", href: "/settings?tab=keys" } : MODELS_FIX };
  }
  const code = input.code && BY_CODE[input.code] ? input.code : BY_TEXT.find(([pattern]) => pattern.test(input.message ?? ""))?.[1];
  return code ? BY_CODE[code] : null;
}

/** What to show next to a file or company whose processing did not finish. */
export function stalledWorkHint(kind: "analysis" | "scan"): ProblemHint {
  return kind === "analysis"
    ? {
        message: "AI analysis did not finish, so this file is stored but not yet in the knowledge base or timeline. Retry the analysis; if it keeps failing, check the keys and models in Settings.",
        fix: AI_KEYS_FIX,
      }
    : {
        message: "The last scan did not finish. Most often no AI key is connected, or a source blocked the fetch. Retry after connecting a key.",
        fix: AI_KEYS_FIX,
      };
}
