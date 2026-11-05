import { monthStart } from "./monthly-cap";
import { readWorkspaceSetting, writeWorkspaceSetting } from "./workspace-settings";
import { providerKey } from "./credentials/runtime";

/**
 * Credits for search and capture. Firecrawl and Tavily report a live balance; Browserless is
 * read from our own records against the allowance entered in Settings. A plan's price sets the
 * value of one credit on its rates, so new usage counts in spend and towards the monthly cap.
 */

export const CREDIT_PROVIDERS = ["firecrawl", "tavily", "browserless"] as const;
export type CreditProvider = (typeof CREDIT_PROVIDERS)[number];

const PLANS_KEY = "credit_plans";
const MICROS_PER_USD = 1_000_000;
const LIVE_TIMEOUT_MS = 5_000;

export interface CreditPlan {
  monthlyCredits: number;
  monthlyPriceUsd: number;
}
export type CreditPlans = Partial<Record<CreditProvider, CreditPlan>>;

export interface LiveBalance {
  plan: string | null;
  limit: number | null;
  used: number | null;
  remaining: number | null;
  resetsOn: string | null;
}

export interface CreditRow {
  provider: CreditProvider;
  label: string;
  entered: CreditPlan | null;
  live: LiveBalance | null;
  /** Credits recorded here this UTC month; an estimate for Browserless. */
  recorded: number;
  used: number | null;
  allowance: number | null;
  remaining: number | null;
  source: "live" | "entered" | "none";
}

export const CREDIT_LABELS: Record<CreditProvider, string> = { firecrawl: "Firecrawl", tavily: "Tavily", browserless: "Browserless" };

export function isCreditProvider(value: unknown): value is CreditProvider {
  return (CREDIT_PROVIDERS as readonly unknown[]).includes(value);
}

export function creditRateMicros(plan: CreditPlan) {
  return plan.monthlyCredits > 0 ? Math.round((plan.monthlyPriceUsd / plan.monthlyCredits) * MICROS_PER_USD) : 0;
}

export function readCreditPlans(db: D1Database) {
  return readWorkspaceSetting<CreditPlans>(db, PLANS_KEY, {});
}

/** Saves a plan and revalues the provider's credit rates; usage already recorded keeps its cost. */
export async function saveCreditPlan(db: D1Database, provider: CreditProvider, plan: CreditPlan | null, now = new Date()) {
  if (plan && (!Number.isInteger(plan.monthlyCredits) || plan.monthlyCredits <= 0 || plan.monthlyCredits > 100_000_000)) {
    throw new RangeError("Enter the plan's monthly credits as a whole number above 0.");
  }
  if (plan && (!Number.isFinite(plan.monthlyPriceUsd) || plan.monthlyPriceUsd < 0 || plan.monthlyPriceUsd > 10_000)) {
    throw new RangeError("Enter a monthly price between $0 and $10,000.");
  }
  const plans = await readCreditPlans(db);
  const next = { ...plans };
  if (plan) next[provider] = plan;
  else delete next[provider];
  await writeWorkspaceSetting(db, PLANS_KEY, next, now);
  await db.prepare(`
    UPDATE rate_versions SET unit_rate_micros = ?, source_note = ?, last_verified_at = ?, updated_at = CURRENT_TIMESTAMP
    WHERE provider_id = (SELECT id FROM providers WHERE slug = ?)
      AND billing_unit = 'per credit' AND status = 'active' AND effective_to IS NULL
  `).bind(
    plan ? creditRateMicros(plan) : 0,
    plan ? `Plan price entered in Settings: $${plan.monthlyPriceUsd} for ${plan.monthlyCredits} credits a month.` : "No plan price entered; credits are recorded at $0.",
    now.toISOString().slice(0, 10),
    provider,
  ).run();
  return next;
}

async function liveJson(url: string, apiKey: string, fetcher: typeof fetch) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIVE_TIMEOUT_MS);
  try {
    const response = await fetcher(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal: controller.signal });
    return response.ok ? await response.json() as unknown : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

export async function fetchFirecrawlBalance(apiKey: string, fetcher: typeof fetch = fetch): Promise<LiveBalance | null> {
  const payload = await liveJson("https://api.firecrawl.dev/v2/team/credit-usage", apiKey, fetcher) as { data?: { remainingCredits?: unknown; planCredits?: unknown; billingPeriodEnd?: unknown } } | null;
  const remaining = count(payload?.data?.remainingCredits);
  if (remaining == null) return null;
  const limit = count(payload?.data?.planCredits);
  const end = payload?.data?.billingPeriodEnd;
  // Top-ups and coupons sit outside the plan, so more can be left than the plan holds; then usage is unknown.
  const used = limit == null || remaining > limit ? null : limit - remaining;
  return { plan: null, limit, remaining, used, resetsOn: typeof end === "string" ? end.slice(0, 10) : null };
}

export async function fetchTavilyBalance(apiKey: string, fetcher: typeof fetch = fetch): Promise<LiveBalance | null> {
  const payload = await liveJson("https://api.tavily.com/usage", apiKey, fetcher) as { account?: { current_plan?: unknown; plan_usage?: unknown; plan_limit?: unknown } } | null;
  const used = count(payload?.account?.plan_usage);
  if (used == null) return null;
  const limit = count(payload?.account?.plan_limit);
  const plan = payload?.account?.current_plan;
  return { plan: typeof plan === "string" ? plan : null, limit, used, remaining: limit == null ? null : Math.max(0, limit - used), resetsOn: null };
}

export function creditRow(provider: CreditProvider, entered: CreditPlan | null, live: LiveBalance | null, recorded: number): CreditRow {
  const base = { provider, label: CREDIT_LABELS[provider], entered, live, recorded };
  if (live) return { ...base, used: live.used, allowance: live.limit, remaining: live.remaining, source: "live" };
  if (entered) return { ...base, used: recorded, allowance: entered.monthlyCredits, remaining: Math.max(0, entered.monthlyCredits - recorded), source: "entered" };
  return { ...base, used: recorded, allowance: null, remaining: null, source: "none" };
}

export async function readCreditRows(
  db: D1Database,
  keys: { firecrawl?: string; tavily?: string } = { firecrawl: providerKey("firecrawl"), tavily: providerKey("tavily") },
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<CreditRow[]> {
  const [plans, recorded, firecrawl, tavily] = await Promise.all([
    readCreditPlans(db),
    db.prepare(`
      SELECT p.slug AS provider, SUM(u.credit_count) AS credits
      FROM usage_events u JOIN providers p ON p.id = u.provider_id
      WHERE u.timestamp >= ? GROUP BY p.slug
    `).bind(monthStart(now)).all<{ provider: string; credits: number }>(),
    keys.firecrawl ? fetchFirecrawlBalance(keys.firecrawl, fetcher) : null,
    keys.tavily ? fetchTavilyBalance(keys.tavily, fetcher) : null,
  ]);
  const totals = new Map(recorded.results.map((row) => [row.provider, Number(row.credits ?? 0)]));
  const live: Record<CreditProvider, LiveBalance | null> = { firecrawl, tavily, browserless: null };
  return CREDIT_PROVIDERS.map((provider) => creditRow(provider, plans[provider] ?? null, live[provider], totals.get(provider) ?? 0));
}
