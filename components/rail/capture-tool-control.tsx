"use client";

import { useEffect, useState } from "react";

interface Option { provider: "firecrawl" | "browserless"; available: boolean; reason: string | null }
interface Settings { selected: "firecrawl" | "browserless"; options: Option[]; policyAcknowledged: boolean; overrides: Array<{ host: string; until: number }> }

const LABELS = { firecrawl: "Firecrawl", browserless: "Browserless" } as const;
const ENDPOINT = "/api/v1/competitive-intelligence/doc-discovery/settings";

// Workspace-level capture tool for documentation scans. Applies to jobs started after the change.
export function CaptureToolControl() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [host, setHost] = useState("");
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    fetch(ENDPOINT).then((r) => r.json()).then(setSettings).catch(() => setError("Capture settings could not be loaded."));
  }, []);

  async function update(body: Record<string, unknown>) {
    setPending(true); setError(null);
    try {
      const response = await fetch(ENDPOINT, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The change could not be saved.");
      setSettings(data);
    } catch (e) { setError(e instanceof Error ? e.message : "The change could not be saved."); } finally { setPending(false); }
  }

  if (!settings) return error ? <p role="alert" className="mb-3 text-sm text-danger">{error}</p> : null;
  return (
    <div className="mb-4 rounded border border-line bg-surface p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-w-0 max-w-full flex-wrap items-center gap-2" htmlFor="capture-tool">Capture tool
          <select id="capture-tool" className="min-w-0 max-w-full rounded border border-line bg-surface p-2" value={settings.selected} disabled={pending}
            onChange={(event) => update({ tool: event.target.value })}>
            {settings.options.map((option) => (
              <option key={option.provider} value={option.provider} disabled={!option.available}>
                {LABELS[option.provider]}{option.available ? "" : ` — unavailable: ${option.reason}`}
              </option>
            ))}
          </select>
        </label>
        <span className="text-ink-muted">Applies to documentation scans started after you change it; a running scan keeps its tool.</span>
      </div>
      {!settings.policyAcknowledged ? (
        <p className="mt-2 text-ink-muted">
          Documentation scans collect public pages only, at low volume, for internal analysis. Some sites’ terms restrict automated access; this is not legal advice.{" "}
          <button type="button" className="text-brand-ink underline" disabled={pending} onClick={() => update({ acknowledgePolicy: true })}>Acknowledge before the first scan</button>
        </p>
      ) : null}
      <details className="mt-2">
        <summary className="cursor-pointer text-ink-muted">Capture override · {settings.overrides.length} active</summary>
        <p className="mt-2 text-ink-muted">Captures one competitor host for 30 days even when its robots.txt disallows it. Most sites&apos; terms prohibit this, so the risk is yours; this is not legal advice. Each approval is logged. Regulator sites are refused.</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <input aria-label="Host to override" placeholder="www.example.com" value={host} onChange={(event) => setHost(event.target.value)} className="rounded border border-line bg-surface p-2" />
          <label className="flex items-center gap-2"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />I accept the terms-of-use risk for this host</label>
          <button type="button" className="text-brand-ink underline disabled:opacity-50" disabled={pending || !accepted || !host.trim()} onClick={() => { void update({ overrideHost: host.trim(), overrideDays: 30, acceptTerms: true }); setHost(""); setAccepted(false); }}>Approve for 30 days</button>
        </div>
        {settings.overrides.length ? (
          <ul className="mt-2 space-y-1">
            {settings.overrides.map((item) => <li key={item.host}>{item.host} · until {new Date(item.until).toISOString().slice(0, 10)} · <button type="button" className="text-brand-ink underline" disabled={pending} onClick={() => void update({ overrideHost: item.host, overrideDays: 0 })}>Remove</button></li>)}
          </ul>
        ) : null}
      </details>
      {error ? <p role="alert" className="mt-2 text-danger">{error}</p> : null}
    </div>
  );
}
