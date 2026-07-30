"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { UsageEvent } from "../lib/types";
import { Badge, Money } from "./ui";

function usageUnits(event: UsageEvent) {
  if (event.creditCount) {
    return {
      primary: `${event.creditCount.toLocaleString()} credits`,
      detail: `${event.pageCount.toLocaleString()} rendered page${event.pageCount === 1 ? "" : "s"}`,
    };
  }
  if (event.searchCount) {
    return {
      primary: `${event.searchCount.toLocaleString()} searches`,
      detail: `${event.toolCalls.toLocaleString()} tool calls`,
    };
  }
  return {
    primary: (event.inputTokens + event.cachedInputTokens + event.outputTokens + event.reasoningTokens).toLocaleString(),
    detail: `${event.outputTokens.toLocaleString()} output tokens`,
  };
}

export function UsageTable({ initialEvents }: { initialEvents: UsageEvent[] }) {
  const events = initialEvents;
  const [search, setSearch] = useState("");
  const [provider, setProvider] = useState("all");
  const [status, setStatus] = useState("all");
  const [source, setSource] = useState("all");

  const filtered = useMemo(() => events.filter((event) => {
    const haystack = `${event.workflow} ${event.task} ${event.model} ${event.traceId}`.toLowerCase();
    return haystack.includes(search.toLowerCase()) && (provider === "all" || event.provider === provider) && (status === "all" || event.status === status) && (source === "all" || event.sourceType === source);
  }), [events, search, provider, status, source]);

  return <>
    <div className="filter-bar">
      <label className="search-field"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search workflow, task, model or trace…" /></label>
      <select aria-label="Provider" value={provider} onChange={(event) => setProvider(event.target.value)}><option value="all">All providers</option>{[...new Map(events.map((event) => [event.provider, event.providerName]))].map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select>
      <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All statuses</option>{[...new Set(events.map((event) => event.status))].map((value) => <option value={value} key={value}>{value}</option>)}</select>
      <select aria-label="Source type" value={source} onChange={(event) => setSource(event.target.value)}><option value="all">All sources</option>{[...new Set(events.map((event) => event.sourceType))].map((value) => <option value={value} key={value}>{value}</option>)}</select>
    </div>
    <div className="table-meta"><span>{filtered.length} events</span><span>{events.length} records loaded from Cost Lab</span></div>
    <div className="table-scroll">
      <table className="data-table usage-table"><thead><tr><th>Timestamp</th><th>Workflow / task</th><th>Provider / model</th><th>Usage</th><th>Latency</th><th>USD cost</th><th>SEK cost</th><th>Status</th><th>Source</th><th /></tr></thead>
      <tbody>{filtered.map((event) => { const units = usageUnits(event); return <tr key={event.id} className={event.calculationStatus === "unresolved" ? "unresolved-row" : ""}>
        <td><span className="primary-cell">{new Date(event.timestamp).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span><small>{new Date(event.timestamp).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</small></td>
        <td><span className="primary-cell">{event.workflow}</span><small>{event.task}</small></td>
        <td><span className="primary-cell">{event.providerName}</span><small>{event.model}</small></td>
        <td><span className="primary-cell">{units.primary}</span><small>{units.detail}</small></td>
        <td>{event.latencyMs ? `${(event.latencyMs / 1000).toFixed(1)}s` : "—"}</td>
        <td className="money-cell"><Money value={event.estimatedCostUsd} /></td>
        <td className="money-cell"><Money value={event.estimatedCostSek} currency="SEK" /></td>
        <td><Badge tone={event.status === "success" ? "positive" : event.status === "partial" ? "warning" : "danger"}>{event.status}</Badge></td>
        <td><Badge tone={event.sourceType === "provider-reported" || event.sourceType === "confirmed" ? "info" : "neutral"}>{event.sourceType}</Badge></td>
        <td><Link className="row-link" href={`/usage/${event.id}`} aria-label={`Inspect ${event.id}`}>→</Link></td>
      </tr>; })}</tbody></table>
    </div>
    {filtered.length === 0 ? <div className="empty-state"><strong>No matching events</strong><p>Adjust or clear the filters to see usage.</p></div> : null}
  </>;
}
