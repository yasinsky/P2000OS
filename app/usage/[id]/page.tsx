import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Money, Section } from "../../../components/ui";
import { calculateCost } from "../../../lib/cost-calculation";
import { getExchangeRate, getRates, getUsageEvents } from "../../../lib/cost-lab-data";

export const metadata: Metadata = { title: "Usage event" };
export const dynamic = "force-dynamic";

export default async function UsageEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [events, rates] = await Promise.all([getUsageEvents(), getRates()]);
  const event = events.find((item) => item.id === id);
  if (!event) notFound();
  const rate = rates.find((item) => item.id === event.rateVersionId) ?? null;
  const exchangeRate = await getExchangeRate(new Date(event.timestamp));
  const calculation = calculateCost({ inputTokens: event.inputTokens, cachedInputTokens: event.cachedInputTokens, outputTokens: event.outputTokens, reasoningTokens: event.reasoningTokens, toolCalls: event.toolCalls, pageCount: event.pageCount, searchCount: event.searchCount, browserMinutes: event.browserMinutes }, rate, event.estimatedCostSek == null ? null : exchangeRate?.rate ?? null);
  return <div className="page-stack detail-page">
    <div className="back-row"><Link href="/usage">← Usage events</Link></div>
    <div className="detail-heading"><div><div className="badge-row"><Badge tone={event.status === "success" ? "positive" : event.status === "partial" ? "warning" : "danger"}>{event.status}</Badge><Badge tone={event.calculationStatus === "unresolved" ? "danger" : "warning"}>{event.calculationStatus}</Badge><Badge tone="neutral">{event.environment}</Badge></div><h1>{event.task}</h1><p>{event.workflow} · {event.providerName} / {event.model}</p></div><div className="detail-total"><span>Estimated cost</span><strong><Money value={event.estimatedCostUsd} /></strong><small>{event.estimatedCostSek != null ? <Money value={event.estimatedCostSek} currency="SEK" /> : "SEK unresolved"}</small></div></div>
    {event.warnings.length ? <div className="alert-banner danger"><span className="alert-icon">!</span><div><strong>Data-quality warning</strong><p>{event.warnings.join(" · ")}</p></div><Link href="/issues" className="alert-action">Open issue →</Link></div> : null}
    <div className="detail-grid">
      <Section title="Cost calculation" description="Recalculated from this event's normalized usage and linked rate" className="span-2"><div className="calculation-summary"><div><span>Rate version</span><strong>{rate?.name ?? "No matching active rate"}</strong><small>{rate ? `Effective ${rate.effectiveFrom}` : "Cost remains unresolved"}</small></div><div><span>Rate source</span><strong>{rate?.sourceType ?? "Unavailable"}</strong><small>{rate?.sourceNote ?? "An active rate version is required."}</small></div><div><span>Exchange rate</span><strong>{calculation.exchangeRate ? `1 USD = ${calculation.exchangeRate} SEK` : "Unavailable"}</strong><small>{calculation.exchangeRate && exchangeRate ? `Effective ${exchangeRate.effectiveDate}` : "USD total remains independent"}</small></div></div><div className="formula-box"><span>Human-readable formula</span><code>{calculation.formula}</code></div>{calculation.components.length ? <div className="component-table">{calculation.components.map((component) => <div key={component.type}><span>{component.type}</span><span>{component.quantity.toLocaleString()} {component.unit}</span><span>× ${component.rate}</span><strong>${component.cost.toFixed(6)}</strong></div>)}<div className="component-total"><span>Total</span><strong>${calculation.totalUsd?.toFixed(6)}</strong></div></div> : null}</Section>
      <Section title="Normalized event" description="Safe fields retained by Cost Lab"><dl className="detail-list"><div><dt>Event ID</dt><dd>{event.externalEventId}</dd></div><div><dt>Timestamp</dt><dd>{event.timestamp}</dd></div><div><dt>Received</dt><dd>{event.receivedAt}</dd></div><div><dt>Project / module</dt><dd>{event.projectName} / {event.module}</dd></div><div><dt>Uncached input</dt><dd>{event.inputTokens.toLocaleString()}</dd></div><div><dt>Cached input</dt><dd>{event.cachedInputTokens.toLocaleString()}</dd></div><div><dt>Output tokens</dt><dd>{event.outputTokens.toLocaleString()}</dd></div><div><dt>Reasoning tokens</dt><dd>{event.reasoningTokens.toLocaleString()}</dd></div><div><dt>Tool calls</dt><dd>{event.toolCalls}</dd></div><div><dt>Latency</dt><dd>{event.latencyMs == null ? "Not reported" : `${event.latencyMs.toLocaleString()} ms`}</dd></div><div><dt>Retry count</dt><dd>{event.retryCount}</dd></div></dl></Section>
      <Section title="Trace & quality" description="Identifiers and diagnostic context"><dl className="detail-list"><div><dt>Request ID</dt><dd>{event.requestId ?? "Not reported"}</dd></div><div><dt>External trace ID</dt><dd>{event.traceId ?? "Not reported"}</dd></div><div><dt>Prompt version</dt><dd>{event.promptVersion ?? "Not reported"}</dd></div><div><dt>Provider-reported cost</dt><dd>{event.providerReportedCostUsd == null ? "Not reported" : `$${event.providerReportedCostUsd.toFixed(6)} (not invoice-confirmed)`}</dd></div><div><dt>Error message</dt><dd>{event.errorMessage ?? "None"}</dd></div>{Object.entries(event.metadata).map(([key, value]) => <div key={key}><dt>{key.replaceAll("_", " ")}</dt><dd>{value}</dd></div>)}</dl><details className="raw-details"><summary>Raw provider usage metadata</summary><pre>{JSON.stringify(event.rawUsage, null, 2)}</pre></details></Section>
    </div>
    <div className="privacy-note"><strong>Prompt and response content were not stored.</strong><span>The ingestion contract accepts usage metadata, not content.</span></div>
  </div>;
}
