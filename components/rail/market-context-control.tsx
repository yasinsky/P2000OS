import Link from "next/link";
import { includesMarketContext } from "../../lib/scope";
import { paramsHref } from "../../lib/result-page";

export function MarketContextControl({ path, params }: {
  path: "/exploration" | "/context";
  params: Record<string, string | string[] | undefined>;
}) {
  const included = includesMarketContext(params.market);
  const href = paramsHref(path, { ...params, market: included ? "0" : undefined, page: undefined, insightPage: undefined, event: undefined });
  return <section aria-label="Regulatory market context" className="my-3 flex flex-wrap items-start justify-between gap-2 rounded-lg border border-line p-3">
    <div className="min-w-0">
      <p className="text-sm font-medium">Regulatory market context · {included ? "Included" : "Hidden"}</p>
      <p className="text-xs text-ink-muted">Independent of company selection. Regulator facts and dates are market context, not a claim that a rule applies to selected companies. Triage status is not event acceptance.</p>
    </div>
    <Link prefetch={false} href={href} className="shrink-0 text-sm text-brand-ink underline">{included ? "Hide regulatory context" : "Include regulatory context"}</Link>
  </section>;
}
