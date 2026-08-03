import type { Metadata } from "next";
import { Badge, PageHeader, Section } from "../../components/ui";
import { getCostLabDetail } from "../../lib/cost-lab-data";
import { ageInDays } from "../../lib/cost-lab-metrics";
import { resolveCostPeriodSelection } from "../../lib/cost-periods";
import type { RateDefinition } from "../../lib/types";

export const metadata: Metadata = { title: "Providers & Rates" };
export const revalidate = 60;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function rateValue(value: number) {
  return value ? `$${value}` : "—";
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

export default async function ProvidersPage({ searchParams }: { searchParams: SearchParams }) {
  const now = new Date();
  const selection = resolveCostPeriodSelection(await searchParams, now);
  const { rates } = await getCostLabDetail({ rates: true, reportingPeriod: selection.current });
  const providers = [...new Map(rates.map((rate) => [rate.provider, rate.providerName])).entries()];

  return <div className="page-stack">
    <PageHeader eyebrow="The source behind every calculation" title="Providers & rates" description={`Rate versions effective during ${selection.current.label}. Lifecycle and verification freshness are shown separately.`} />
    <div className="provider-summary">{providers.map(([slug, name]) => {
      const providerRates = rates.filter((rate) => rate.provider === slug);
      const activeRates = providerRates.filter((rate) => rate.status === "active");
      const overdueRates = activeRates.filter((rate) => ageInDays(rate.lastVerifiedAt, now) > 7);
      const actionRate = overdueRates[0] ?? activeRates[0] ?? providerRates[0];
      const label = !activeRates.length ? "Configuration required" : overdueRates.length ? "Verification overdue" : "Current";
      const tone = !activeRates.length ? "danger" : overdueRates.length ? "warning" : "positive";
      return <div key={slug}>
        <span className="provider-mark">{name.slice(0, 1)}</span>
        <div><strong>{name}</strong><small>{activeRates.length} active · {providerRates.length} effective in period</small></div>
        <Badge tone={tone}>{label}</Badge>
        {actionRate ? <RateActions rate={actionRate} /> : null}
      </div>;
    })}</div>
    {!rates.length ? <div className="empty-state"><strong>No effective rates in this period</strong><p>Choose another reporting period or add an effective-dated rate version.</p></div> : <Section title="Rate inventory" description="Lifecycle answers whether a rate can resolve usage; verification freshness answers whether a person should recheck its source.">
      <div className="table-scroll"><table className="data-table rates-table"><thead><tr><th>Provider / product</th><th>Billing unit</th><th>Input</th><th>Cached input</th><th>Output / unit</th><th>Effective</th><th>Source</th><th>Verified</th><th>Lifecycle</th><th>Freshness</th><th /></tr></thead><tbody>{rates.map((rate) => {
        const age = ageInDays(rate.lastVerifiedAt, now);
        const overdue = rate.status === "active" && age > 7;
        return <tr key={rate.id} id={`rate-${rate.id}`}><td><span className="primary-cell">{rate.providerName}</span><small>{rate.name}<br /><code>{rate.model || "Provider-level rate"}</code></small></td><td>{rate.billingUnit}</td><td>{rateValue(rate.inputRate)}</td><td>{rateValue(rate.cachedInputRate)}</td><td>{rateValue(rate.outputRate || rate.unitRate)}</td><td><span className="primary-cell">{rate.effectiveFrom}</span><small>{rate.effectiveTo ? `to ${rate.effectiveTo}` : "No end date"}</small></td><td>{rate.sourceUrl ? <a className="text-link" href={rate.sourceUrl} target="_blank" rel="noreferrer">{rate.sourceType} ↗</a> : <span>{rate.sourceType}</span>}<small>{rate.sourceNote || "No source note"}</small></td><td>{rate.lastVerifiedAt}<small>{age} days ago</small></td><td><Badge tone={lifecycleTone(rate.status)}>{lifecycleLabel(rate.status)}</Badge></td><td><Badge tone={rate.status !== "active" ? "neutral" : overdue ? "warning" : "positive"}>{rate.status !== "active" ? "Not applicable" : overdue ? "Verification overdue" : "Current"}</Badge></td><td><RateActions rate={rate} /></td></tr>;
      })}</tbody></table></div>
    </Section>}
    <Section title="How token rates are applied" description="The same centralized calculation is used for ingestion and display."><div className="formula-examples"><div><span>Uncached input tokens</span><code>input_tokens ÷ 1,000,000 × input_rate</code></div><div><span>Cached input tokens</span><code>cached_input_tokens ÷ 1,000,000 × cached_input_rate</code></div><div><span>Output tokens</span><code>output_tokens ÷ 1,000,000 × output_rate</code></div><div><span>Fixed units</span><code>quantity × per_unit_rate</code></div></div></Section>
  </div>;
}
