import type { Metadata } from "next";
import { CompanyLogo } from "../../components/company-logo";
import { Badge, PageHeader, Section } from "../../components/ui";
import {
  getCostLabDetail,
  getProviderRateSummaries,
  type ProviderRateSummary,
} from "../../lib/cost-lab-data";
import { ageInDays } from "../../lib/cost-lab-metrics";
import { resolveCostPeriodSelection } from "../../lib/cost-periods";
import type { RateDefinition } from "../../lib/types";

export const metadata: Metadata = { title: "Providers & Rates" };
export const revalidate = 60;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function rateValue(value: number, rate: RateDefinition) {
  if (value) return `$${value}`;
  if (rate.provider === "firecrawl" || rate.provider === "tavily") {
    return <span className="placeholder-rate">Free-tier placeholder rate</span>;
  }
  return "—";
}

function lifecycleTone(status: RateDefinition["status"]) {
  if (status === "active") return "positive" as const;
  if (status === "draft") return "warning" as const;
  return "neutral" as const;
}

function lifecycleLabel(status: RateDefinition["status"]) {
  if (status === "active") return "Active";
  if (status === "draft") return "Draft";
  return "Expired";
}

function RateActions({ rate }: { rate: RateDefinition }) {
  return <details className="context-menu">
    <summary aria-label={`Actions for ${rate.name}`}>•••</summary>
    <div>
      <strong>{rate.status === "active" ? "Verify this rate" : "Rate actions"}</strong>
      {rate.status === "active" ? <p>Compare the stored values with the provider’s current pricing. Updating the verification date still requires the rate-management workflow.</p> : <p>{rate.status === "draft" ? "Check the values and effective date before activating this draft." : "This historical version is retained for past usage calculations."}</p>}
      {rate.sourceUrl ? <a className="button secondary" href={rate.sourceUrl} target="_blank" rel="noreferrer">Open pricing source ↗</a> : <span className="muted">No pricing source is linked</span>}
    </div>
  </details>;
}

function ProviderCards({
  providers,
  rates,
  now,
}: {
  providers: ProviderRateSummary[];
  rates: RateDefinition[];
  now: Date;
}) {
  return <div className="provider-summary">{providers.map((provider) => {
    const providerRates = rates.filter((rate) => rate.provider === provider.slug);
    const activeRates = providerRates.filter((rate) => rate.status === "active");
    const overdueRates = activeRates.filter((rate) => ageInDays(rate.lastVerifiedAt, now) > 7);
    const actionRate = overdueRates[0] ?? activeRates[0] ?? providerRates[0];
    const label = !activeRates.length ? "Configuration required" : overdueRates.length ? "Verification overdue" : "Current";
    const tone = !activeRates.length ? "danger" : overdueRates.length ? "warning" : "positive";
    return <div key={provider.slug}>
      <CompanyLogo name={provider.name} logoUrl={provider.logoUrl} />
      <div><strong>{provider.name}</strong><small>{activeRates.length} active · {provider.effectiveRateCount} effective in period</small></div>
      <Badge tone={tone}>{label}</Badge>
      {actionRate ? <RateActions rate={actionRate} /> : null}
    </div>;
  })}</div>;
}

function RateInventory({ rates, now }: { rates: RateDefinition[]; now: Date }) {
  return <div className="table-scroll"><table className="data-table rates-table"><thead><tr><th>Provider / product</th><th>Billing unit</th><th>Input</th><th>Cached input</th><th>Output / unit</th><th>Effective</th><th>Source</th><th>Verified</th><th>Lifecycle</th><th>Freshness</th><th /></tr></thead><tbody>{rates.map((rate) => {
    const age = ageInDays(rate.lastVerifiedAt, now);
    const overdue = rate.status === "active" && age > 7;
    return <tr key={rate.id} id={`rate-${rate.id}`}><td><div className="provider-product"><CompanyLogo name={rate.providerName} logoUrl={rate.providerLogoUrl ?? null} /><div><span className="primary-cell">{rate.providerName}</span><small>{rate.name}<br /><code>{rate.model || "Provider-level rate"}</code></small></div></div></td><td>{rate.billingUnit}</td><td>{rateValue(rate.inputRate, rate)}</td><td>{rateValue(rate.cachedInputRate, rate)}</td><td>{rateValue(rate.outputRate || rate.unitRate, rate)}</td><td><span className="primary-cell">{rate.effectiveFrom}</span><small>{rate.effectiveTo ? `to ${rate.effectiveTo}` : "No end date"}</small></td><td>{rate.sourceUrl ? <a className="text-link" href={rate.sourceUrl} target="_blank" rel="noreferrer">{rate.sourceType} ↗</a> : <span>{rate.sourceType}</span>}<small>{rate.sourceNote || "No source note"}</small></td><td>{rate.lastVerifiedAt}<small>{age} days ago</small></td><td><Badge tone={lifecycleTone(rate.status)}>{lifecycleLabel(rate.status)}</Badge></td><td><Badge tone={rate.status !== "active" ? "neutral" : overdue ? "warning" : "positive"}>{rate.status !== "active" ? "Not applicable" : overdue ? "Verification overdue" : "Current"}</Badge></td><td><RateActions rate={rate} /></td></tr>;
  })}</tbody></table></div>;
}

export default async function ProvidersPage({ searchParams }: { searchParams: SearchParams }) {
  const now = new Date();
  const selection = resolveCostPeriodSelection(await searchParams, now);
  const [{ rates }, providers] = await Promise.all([
    getCostLabDetail({ rates: true, reportingPeriod: selection.current }),
    getProviderRateSummaries(selection.current),
  ]);
  const activeProviders = providers.filter((provider) => provider.status === "active" && provider.activeRateCount > 0);
  const retiredProviders = providers.filter((provider) => provider.status !== "active" || provider.activeRateCount === 0);
  const activeProviderSlugs = new Set(activeProviders.map((provider) => provider.slug));
  const activeRates = rates.filter((rate) => activeProviderSlugs.has(rate.provider));

  return <div className="page-stack">
    <PageHeader eyebrow="The source behind every calculation" title="Providers & rates" description={`Rate versions effective during ${selection.current.label}. Lifecycle and verification freshness are shown separately.`} />
    <ProviderCards providers={activeProviders} rates={rates} now={now} />
    {!activeRates.length ? <div className="empty-state"><strong>No active effective rates in this period</strong><p>Choose another reporting period or add an effective-dated rate version.</p></div> : <Section title="Rate inventory" description="Lifecycle answers whether a rate can resolve usage; verification freshness answers whether a person should recheck its source.">
      <RateInventory rates={activeRates} now={now} />
    </Section>}
    {retiredProviders.length ? <details className="retired-providers"><summary>Retired/unconfigured providers <Badge tone="neutral">{retiredProviders.length}</Badge></summary><div><p>Providers without an active rate stay available for historical attribution but are hidden from the working set.</p><ProviderCards providers={retiredProviders} rates={rates} now={now} /></div></details> : null}
    <Section title="How token rates are applied" description="The same centralized calculation is used for ingestion and display."><div className="formula-examples"><div><span>Uncached input tokens</span><code>input_tokens ÷ 1,000,000 × input_rate</code></div><div><span>Cached input tokens</span><code>cached_input_tokens ÷ 1,000,000 × cached_input_rate</code></div><div><span>Output tokens</span><code>output_tokens ÷ 1,000,000 × output_rate</code></div><div><span>Fixed units</span><code>quantity × per_unit_rate</code></div></div></Section>
  </div>;
}
