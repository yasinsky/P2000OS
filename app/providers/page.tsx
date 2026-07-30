import type { Metadata } from "next";
import { Badge, PageHeader, Section } from "../../components/ui";
import { getCostLabDetail } from "../../lib/cost-lab-data";
import { ageInDays } from "../../lib/cost-lab-metrics";

export const metadata: Metadata = { title: "Providers & Rates" };
export const revalidate = 60;

function rateValue(value: number) {
  return value ? `$${value}` : "—";
}

export default async function ProvidersPage() {
  const now = new Date();
  const { rates } = await getCostLabDetail({ rates: true });
  const providers = [...new Map(rates.map((rate) => [rate.provider, rate.providerName])).entries()];
  return <div className="page-stack"><PageHeader eyebrow="The source behind every calculation" title="Providers & rates" description="Versioned prices keep historical usage accurate; draft rates never resolve new events." /><div className="provider-summary">{providers.map(([slug, name]) => {
    const providerRates = rates.filter((rate) => rate.provider === slug);
    const activeRates = providerRates.filter((rate) => rate.status === "active");
    const stale = activeRates.some((rate) => ageInDays(rate.lastVerifiedAt, now) > 7);
    return <div key={slug}><span className="provider-mark">{name.slice(0, 1)}</span><div><strong>{name}</strong><small>{activeRates.length} active {activeRates.length === 1 ? "rate" : "rates"}</small></div><Badge tone={!activeRates.length || stale ? "warning" : "positive"}>{!activeRates.length ? "no active rate" : stale ? "review due" : "current"}</Badge></div>;
  })}</div><Section title="Rate inventory" description="Values come directly from effective-dated database rows."><div className="table-scroll"><table className="data-table rates-table"><thead><tr><th>Provider / product</th><th>Billing unit</th><th>Input</th><th>Cached input</th><th>Output / unit</th><th>Effective</th><th>Source</th><th>Verified</th><th>Status</th></tr></thead><tbody>{rates.map((rate) => {
    const stale = ageInDays(rate.lastVerifiedAt, now) > 7;
    return <tr key={rate.id}><td><span className="primary-cell">{rate.providerName}</span><small>{rate.name}<br /><code>{rate.model || "Provider-level rate"}</code></small></td><td>{rate.billingUnit}</td><td>{rateValue(rate.inputRate)}</td><td>{rateValue(rate.cachedInputRate)}</td><td>{rateValue(rate.outputRate || rate.unitRate)}</td><td><span className="primary-cell">{rate.effectiveFrom}</span><small>{rate.effectiveTo ? `to ${rate.effectiveTo}` : "No end date"}</small></td><td>{rate.sourceUrl ? <a className="text-link" href={rate.sourceUrl} target="_blank" rel="noreferrer">{rate.sourceType} ↗</a> : <span>{rate.sourceType}</span>}<small>{rate.sourceNote || "No source note"}</small></td><td>{rate.lastVerifiedAt}<small>{ageInDays(rate.lastVerifiedAt, now)} days ago</small></td><td><Badge tone={rate.status !== "active" || stale ? "warning" : "positive"}>{rate.status}</Badge></td></tr>;
  })}</tbody></table></div></Section><Section title="How token rates are applied" description="The same centralized calculation is used for ingestion and display."><div className="formula-examples"><div><span>Uncached input tokens</span><code>input_tokens ÷ 1,000,000 × input_rate</code></div><div><span>Cached input tokens</span><code>cached_input_tokens ÷ 1,000,000 × cached_input_rate</code></div><div><span>Output tokens</span><code>output_tokens ÷ 1,000,000 × output_rate</code></div><div><span>Fixed units</span><code>quantity × per_unit_rate</code></div></div></Section></div>;
}
