"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { UsageEvent } from "../lib/types";
import { Badge, Money } from "./ui";

export function UsageTable({ initialEvents }: { initialEvents: UsageEvent[] }) {
  const [events, setEvents] = useState(initialEvents);
  const [search, setSearch] = useState("");
  const [provider, setProvider] = useState("all");
  const [status, setStatus] = useState("all");
  const [source, setSource] = useState("all");

  useEffect(() => {
    fetch("/api/v1/usage-events").then((response) => response.json()).then((data: { events?: UsageEvent[] }) => {
      if (data.events?.length) setEvents([...data.events, ...initialEvents]);
    }).catch(() => undefined);
  }, [initialEvents]);

  const filtered = useMemo(() => events.filter((event) => {
    const haystack = `${event.workflow} ${event.task} ${event.model} ${event.traceId}`.toLowerCase();
    return haystack.includes(search.toLowerCase()) && (provider === "all" || event.provider === provider) && (status === "all" || event.status === status) && (source === "all" || event.sourceType === source);
  }), [events, search, provider, status, source]);

  return <>
    <div className="filter-bar">
      <label className="search-field"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search workflow, task, model or trace…" /></label>
      <select aria-label="Provider" value={provider} onChange={(event) => setProvider(event.target.value)}><option value="all">All providers</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="google">Google Gemini</option></select>
      <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All statuses</option><option value="success">Success</option><option value="failed">Failed</option></select>
      <select aria-label="Source type" value={source} onChange={(event) => setSource(event.target.value)}><option value="all">All sources</option><option value="estimated">Estimated</option><option value="provider-reported">Provider-reported</option></select>
      <button className="filter-button">More filters <span>2</span></button>
    </div>
    <div className="table-meta"><span>{filtered.length} events</span><span>Showing 30-day seed data and newly ingested events</span></div>
    <div className="table-scroll">
      <table className="data-table usage-table"><thead><tr><th>Timestamp</th><th>Workflow / task</th><th>Provider / model</th><th>Tokens</th><th>Latency</th><th>USD cost</th><th>SEK cost</th><th>Status</th><th>Source</th><th /></tr></thead>
      <tbody>{filtered.slice(0, 40).map((event) => <tr key={`${event.id}-${event.externalEventId}`} className={event.calculationStatus === "unresolved" ? "unresolved-row" : ""}>
        <td><span className="primary-cell">{new Date(event.timestamp).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span><small>{new Date(event.timestamp).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</small></td>
        <td><span className="primary-cell">{event.workflow}</span><small>{event.task}</small></td>
        <td><span className="primary-cell">{event.providerName}</span><small>{event.model}</small></td>
        <td><span className="primary-cell">{(event.inputTokens + event.outputTokens).toLocaleString()}</span><small>{event.outputTokens.toLocaleString()} out</small></td>
        <td>{event.latencyMs ? `${(event.latencyMs / 1000).toFixed(1)}s` : "—"}</td>
        <td className="money-cell"><Money value={event.estimatedCostUsd} /></td>
        <td className="money-cell"><Money value={event.estimatedCostSek} currency="SEK" /></td>
        <td><Badge tone={event.status === "success" ? "positive" : "danger"}>{event.status}</Badge></td>
        <td><Badge tone={event.sourceType === "provider-reported" ? "info" : "neutral"}>{event.sourceType}</Badge></td>
        <td><Link className="row-link" href={`/usage/${event.id}`} aria-label={`Inspect ${event.id}`}>→</Link></td>
      </tr>)}</tbody></table>
    </div>
    {filtered.length === 0 ? <div className="empty-state"><strong>No matching events</strong><p>Adjust or clear the filters to see usage.</p></div> : null}
  </>;
}
