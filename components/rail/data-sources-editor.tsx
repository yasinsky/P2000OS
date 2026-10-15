"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { detectDataSourceType } from "../../lib/competitive-intelligence/data-sources";
import { CI_DATA_SOURCE_TYPES, type CiDataSource, type CiDataSourceType } from "../../lib/competitive-intelligence/types";
import { Button } from "./primitives";

const ICON: Record<CiDataSourceType, string> = { website: "🌐", linkedin: "💼", instagram: "📷", other: "🔗" };
const LABEL = Object.fromEntries(CI_DATA_SOURCE_TYPES) as Record<CiDataSourceType, string>;
const NOTE: Partial<Record<CiDataSourceType, string>> = {
  linkedin: "Kept as a reference. Posts are not collected automatically; add them with Upload.",
  instagram: "Kept as a reference. Posts are not collected automatically; add them with Upload.",
};

/** Host plus path, so two pages on one site read differently. */
const hostOf = (url: string) => {
  try {
    const { hostname, pathname } = new URL(url);
    return `${hostname.replace(/^www\./, "")}${pathname === "/" ? "" : pathname.replace(/\/$/, "")}`;
  } catch {
    return url;
  }
};

/** Chips for the places a regulator publishes. Edit and delete appear on hover or focus. */
export function DataSourcesEditor({ companyId, initial, disabled = false }: { companyId: string; initial: CiDataSource[]; disabled?: boolean }) {
  const router = useRouter();
  const [sources, setSources] = useState(initial);
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [url, setUrl] = useState("");
  const [type, setType] = useState<CiDataSourceType>("website");
  const [typeTouched, setTypeTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: CiDataSource[]) {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dataSources: next }),
      });
      const body = (await response.json()) as { dataSources?: CiDataSource[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not save the data sources.");
      setSources(body.dataSources ?? next);
      setEditing(null);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the data sources.");
    } finally {
      setPending(false);
    }
  }

  function begin(target: number | "new") {
    const current = target === "new" ? null : sources[target];
    setEditing(target);
    setUrl(current?.url ?? "");
    setType(current?.type ?? "website");
    setTypeTouched(Boolean(current));
    setError(null);
  }

  function submit() {
    const value = url.trim();
    if (!value) return;
    const entry: CiDataSource = { url: value, type };
    void save(editing === "new" ? [...sources, entry] : sources.map((source, index) => (index === editing ? entry : source)));
  }

  return (
    <div>
      <p id="data-sources" className="text-xs font-medium text-ink-muted">Data sources</p>
      <p className="mb-2 text-xs text-ink-muted">Places this regulator publishes. Websites are collected on each scan.</p>
      <ul className="flex flex-wrap gap-2">
        {sources.map((source, index) => (
          <li key={source.url} className="group inline-flex max-w-full items-center gap-1.5 rounded-full bg-subtle py-1 pl-2.5 pr-1.5 text-sm text-ink" title={NOTE[source.type]}>
            <span aria-hidden="true">{ICON[source.type]}</span>
            <a href={source.url} target="_blank" rel="noreferrer" className="min-w-0 truncate hover:underline">{hostOf(source.url)}</a>
            <span className="text-xs text-ink-muted">{LABEL[source.type]}</span>
            {disabled ? null : (
              <span className="inline-flex items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                <button type="button" aria-label={`Edit ${hostOf(source.url)}`} disabled={pending} onClick={() => begin(index)} className="rounded-full p-1 text-ink-muted hover:bg-surface hover:text-ink">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                </button>
                <button type="button" aria-label={`Remove ${hostOf(source.url)}`} disabled={pending} onClick={() => void save(sources.filter((_, position) => position !== index))} className="rounded-full p-1 text-ink-muted hover:bg-surface hover:text-danger">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="m6 6 1 14h10l1-14" /></svg>
                </button>
              </span>
            )}
          </li>
        ))}
        {disabled ? null : (
          <li>
            <button type="button" onClick={() => begin("new")} disabled={pending} className="inline-flex items-center gap-1 rounded-full border border-dashed border-line-strong px-3 py-1 text-sm text-brand-ink hover:bg-brand-tint">+ Add data source</button>
          </li>
        )}
      </ul>
      {!sources.length ? <p className="mt-2 text-sm text-ink-muted">No data sources yet. Add the regulator&apos;s website so scans have somewhere to collect from.</p> : null}
      {editing !== null ? (
        <form onSubmit={(event) => { event.preventDefault(); submit(); }} className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-line p-3">
          <label className="min-w-56 flex-1 text-xs font-medium text-ink-muted">
            Address
            <input
              autoFocus
              required
              type="url"
              value={url}
              placeholder="https://www.example.org/news"
              onChange={(event) => { setUrl(event.target.value); if (!typeTouched) setType(detectDataSourceType(event.target.value.trim())); }}
              className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm font-normal text-ink"
            />
          </label>
          <label className="text-xs font-medium text-ink-muted">
            Type
            <select value={type} onChange={(event) => { setType(event.target.value as CiDataSourceType); setTypeTouched(true); }} className="mt-1 block h-9 rounded-md border border-line-strong bg-surface px-2 text-sm font-normal text-ink">
              {CI_DATA_SOURCE_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <Button type="submit" disabled={pending || !url.trim()}>{pending ? "Saving…" : editing === "new" ? "Add" : "Save"}</Button>
          <Button variant="outlined" onClick={() => setEditing(null)} disabled={pending}>Cancel</Button>
        </form>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </div>
  );
}
