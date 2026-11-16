/** The providers a workspace can bring its own key for, grouped by what they do, with setup guidance. */

export type CredentialProvider = "openai" | "anthropic" | "google" | "firecrawl" | "browserless" | "tavily";

export interface CredentialGuide {
  provider: CredentialProvider;
  label: string;
  signupUrl: string;
  keysUrl: string;
  /** What the free tier gives, in one line, so the choice is informed. */
  freeTier: string;
  steps: string[];
  /** Cheap shape check; a wrong shape is rejected before anything is stored. */
  pattern: RegExp;
  example: string;
}

export interface CredentialCategory {
  id: "ai" | "pages" | "search";
  label: string;
  purpose: string;
  providers: CredentialGuide[];
}

export const CREDENTIAL_CATEGORIES: CredentialCategory[] = [
  {
    id: "ai",
    label: "AI models",
    purpose: "Reads and summarises sources, classifies changes and drafts text. Connect at least one; the router uses whichever you have.",
    providers: [
      {
        provider: "google", label: "Gemini (Google AI Studio)", signupUrl: "https://aistudio.google.com", keysUrl: "https://aistudio.google.com/apikey",
        freeTier: "Free tier with rate limits. Google may use free-tier inputs to improve its products, so it never receives email or upload content.",
        steps: ["Sign in to Google AI Studio with a Google account.", "Open Get API key and create a key in a new project.", "Paste it here."],
        // Keys created since 2026 are "auth keys" with a different prefix (AQ.…); the live check on save is the real test.
        pattern: /^(AIza[0-9A-Za-z_-]{30,60}|AQ\.[0-9A-Za-z_.-]{20,})$/, example: "AIza… or AQ.…",
      },
      {
        provider: "openai", label: "OpenAI", signupUrl: "https://platform.openai.com/signup", keysUrl: "https://platform.openai.com/api-keys",
        freeTier: "No free tier; prepaid credit. Set a low monthly limit under Billing before connecting.",
        steps: ["Create an account and add a small prepaid balance.", "Under API keys, create a key restricted to the models you need.", "Paste it here."],
        pattern: /^sk-[0-9A-Za-z_-]{20,}$/, example: "sk-…",
      },
      {
        provider: "anthropic", label: "Anthropic", signupUrl: "https://console.anthropic.com", keysUrl: "https://console.anthropic.com/settings/keys",
        freeTier: "No free tier; prepaid credit with a spend limit you can set in the console.",
        steps: ["Create a console account and add a small credit balance.", "Under API keys, create a key.", "Paste it here."],
        pattern: /^sk-ant-[0-9A-Za-z_-]{20,}$/, example: "sk-ant-…",
      },
    ],
  },
  {
    id: "pages",
    label: "Page fetching",
    purpose: "Loads competitor pages, including ones that need a real browser. Connect one.",
    providers: [
      {
        provider: "firecrawl", label: "Firecrawl", signupUrl: "https://www.firecrawl.dev", keysUrl: "https://www.firecrawl.dev/app/api-keys",
        freeTier: "Free plan with a one-off credit allowance.",
        steps: ["Sign up for the free plan.", "Copy the key from the API keys page.", "Paste it here."],
        pattern: /^fc-[0-9A-Za-z]{16,}$/, example: "fc-…",
      },
      {
        provider: "browserless", label: "Browserless", signupUrl: "https://www.browserless.io", keysUrl: "https://account.browserless.io",
        freeTier: "Free plan with a small monthly allowance of browser time.",
        steps: ["Sign up for the free plan.", "Copy the API token from the account page.", "Paste it here."],
        pattern: /^[0-9A-Za-z-]{20,}$/, example: "token",
      },
    ],
  },
  {
    id: "search",
    label: "Web search",
    purpose: "Finds sources and facts about a company. Without it, the app falls back to a slower model-based search.",
    providers: [
      {
        provider: "tavily", label: "Tavily", signupUrl: "https://app.tavily.com", keysUrl: "https://app.tavily.com/home",
        freeTier: "Free plan with a monthly allowance of searches.",
        steps: ["Sign up for the free plan.", "Copy the key from the dashboard.", "Paste it here."],
        pattern: /^tvly-[0-9A-Za-z_-]{16,}$/, example: "tvly-…",
      },
    ],
  },
];

export const CREDENTIAL_PROVIDERS: CredentialProvider[] = CREDENTIAL_CATEGORIES.flatMap((category) => category.providers.map((guide) => guide.provider));

export function credentialGuide(provider: string): CredentialGuide | undefined {
  for (const category of CREDENTIAL_CATEGORIES) {
    const found = category.providers.find((guide) => guide.provider === provider);
    if (found) return found;
  }
  return undefined;
}

/** The guides as plain data for a client component: the key-shape RegExp is not serialisable and stays on the server. */
export function clientCategories() {
  return CREDENTIAL_CATEGORIES.map((category) => ({
    ...category,
    providers: category.providers.map((guide) => {
      const plain: Record<string, unknown> = { ...guide };
      delete plain.pattern;
      return plain as unknown as Omit<CredentialGuide, "pattern">;
    }),
  }));
}
