"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { FormEvent } from "react";
import { taskDisplayLabel } from "../lib/cost-lab-workflow-label";
import type { UsageEvent } from "../lib/types";
import { CompanyLogo } from "./company-logo";
import { Badge, Money } from "./ui";

function usageUnits(event: UsageEvent) {
  if (event.creditCount) return { primary: `${event.creditCount.toLocaleString()} credits`, detail: `${event.pageCount.toLocaleString()} rendered page${event.pageCount === 1 ? "" : "s"}` };
  if (event.searchCount) return { primary: `${event.searchCount.toLocaleString()} searches`, detail: `${event.toolCalls.toLocaleString()} tool calls` };
  return { primary: `${(event.inputTokens + event.cachedInputTokens + event.outputTokens + event.reasoningTokens).toLocaleString()} tokens`, detail: `${event.outputTokens.toLocaleString()} output · ${event.reasoningTokens.toLocaleString()} reasoning` };
}

export function UsageTable({ events, total, page, pageSize, filters, providers }: {
  events: UsageEvent[];
  total: number;
  page: number;
  pageSize: 20 | 40 | 60 | 100;
  filters: { search: string; provider: string; status: string; source: string };
  providers: Array<{ value: string; label: string }>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, pageCount);
  const firstEvent = total ? (currentPage - 1) * pageSize + 1 : 0;
  const lastEvent = Math.min(currentPage * pageSize, total);

  function href(changes: Record<string, string | number | null>) {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value == null || value === "" || value === "all") next.delete(key);
      else next.set(key, String(value));
    }
    return `${pathname}?${next.toString()}`;
  }

  function changeFilter(key: string, value: string) {
    router.push(href({ [key]: value, page: null }));
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("search") ?? "").trim();
    changeFilter("search", value);
  }

  return <>
    <form className="filter-bar" onSubmit={submitSearch}>
      <label className="search-field"><span>⌕</span><input name="search" defaultValue={filters.search} placeholder="Search workflow, task, model or trace…" /></label>
      <select aria-label="Provider" value={filters.provider} onChange={(event) => changeFilter("provider", event.target.value)}><option value="all">All providers</option>{providers.map(({ value, label }) => <option value={value} key={value}>{label}</option>)}</select>
      <select aria-label="Status" value={filters.status} onChange={(event) => changeFilter("status", event.target.value)}><option value="all">All statuses</option>{["success", "failed", "partial"].map((value) => <option value={value} key={value}>{value}</option>)}</select>
      <select aria-label="Source type" value={filters.source} onChange={(event) => changeFilter("source", event.target.value)}><option value="all">All sources</option>{["estimated", "provider-reported", "confirmed"].map((value) => <option value={value} key={value}>{value}</option>)}</select>
      <button className="button secondary" type="submit">Search</button>
    </form>
    <div className="table-meta"><span>{firstEvent}–{lastEvent} of {total} events</span><span>Loaded from Cost Lab on demand</span></div>
    <div className="table-scroll"><table className="data-table usage-table"><thead><tr><th>Timestamp</th><th>Workflow / task</th><th>Provider / model</th><th>Usage</th><th>Latency</th><th>USD cost</th><th>SEK cost</th><th>Status</th><th>Source</th><th /></tr></thead><tbody>{events.map((event) => { const units = usageUnits(event); return <tr key={event.id} className={event.calculationStatus === "unresolved" ? "unresolved-row" : ""}>
      <td><span className="primary-cell">{new Date(event.timestamp).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span><small>{new Date(event.timestamp).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</small></td>
      <td><span className="primary-cell">{event.workflowLabel ?? event.workflow}</span><small>{taskDisplayLabel(event.task)}</small></td><td><div className="provider-product"><CompanyLogo name={event.providerName} logoUrl={event.providerLogoUrl ?? null} /><div><span className="primary-cell">{event.providerName}</span><small>{event.model}</small></div></div></td><td><span className="primary-cell">{units.primary}</span><small>{units.detail}</small></td><td>{event.latencyMs ? `${(event.latencyMs / 1000).toFixed(1)}s` : "—"}</td><td className="money-cell"><Money value={event.estimatedCostUsd} />{event.estimatedCostUsd === 0 && (event.provider === "firecrawl" || event.provider === "tavily") ? <small>Free-tier placeholder rate</small> : null}</td><td className="money-cell"><Money value={event.estimatedCostSek} currency="SEK" /></td><td><Badge tone={event.status === "success" ? "positive" : event.status === "partial" ? "warning" : "danger"}>{event.status}</Badge></td><td><Badge tone={event.sourceType === "provider-reported" || event.sourceType === "confirmed" ? "info" : "neutral"}>{event.sourceType}</Badge></td><td><Link className="row-link" href={`/usage/${event.id}`} aria-label={`Inspect ${event.id}`}>→</Link></td>
    </tr>; })}</tbody></table></div>
    {!events.length ? <div className="empty-state"><strong>No matching events</strong><p>Adjust or clear the filters to see usage.</p></div> : null}
    {total ? <nav className="table-pagination" aria-label="Usage event pages"><label>Events per page<select value={pageSize} onChange={(event) => router.push(href({ pageSize: event.target.value, page: null }))}>{[20, 40, 60, 100].map((size) => <option key={size} value={size}>{size}</option>)}</select></label><span>Page {currentPage} of {pageCount}</span><div><Link className={currentPage === 1 ? "disabled" : ""} href={href({ page: Math.max(1, currentPage - 1) })} aria-disabled={currentPage === 1}>← Previous</Link><Link className={currentPage === pageCount ? "disabled" : ""} href={href({ page: Math.min(pageCount, currentPage + 1) })} aria-disabled={currentPage === pageCount}>Next →</Link></div></nav> : null}
  </>;
}
