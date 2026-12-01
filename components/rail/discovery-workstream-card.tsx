"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Pill } from "./primitives";
import type { DiscoveryState } from "../../lib/competitive-intelligence/discovery/lifecycle";

const BASE = "/api/v1/competitive-intelligence/discovery";

export interface CardCandidate { url: string; label: string; tier: string; score: number; reasons: string[]; snippet?: string; identity?: string }
export interface CardWorkstream {
  id: string; companyId: string; companyName: string; lane: string; laneLabel: string; state: DiscoveryState; stateLabel: string;
  candidates: CardCandidate[]; dismissedReason: string | null; monitoredUrl: string | null;
}

async function post(path: string, body: unknown) {
  const response = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(data.error ?? "The request could not be completed.");
  return data;
}

const TIER_LABEL: Record<string, string> = { A: "Company's own site", B: "Linked from the company site", C: "Another site" };

/** One workstream: confirm a found address, enter one by hand, or decide the company has none. */
export function DiscoveryWorkstreamCard({ item }: { item: CardWorkstream }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState("");

  async function act(label: string, work: () => Promise<unknown>) {
    setBusy(label); setError(null);
    try { await work(); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "The request could not be completed."); }
    finally { setBusy(null); }
  }
  const person = (action: string, reason?: string) => act(action, () => post(`/workstreams/${encodeURIComponent(item.id)}`, { action, reason }));
  const confirm = (url: string) => act(`confirm:${url}`, () => post("/release-notes/confirm", { workstreamId: item.id, url }));
  const search = () => act("search", () => post("/release-notes", { companyId: item.companyId, refresh: true }));

  const waiting = item.state === "awaiting_confirm";
  return (
    <li className="rounded border border-line bg-surface p-3 text-sm" data-workstream={item.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p><strong>{item.companyName}</strong> <span className="text-ink-muted">· {item.laneLabel}</span></p>
        <Pill tone={item.state === "monitoring" || item.state === "done" ? "success" : item.state === "failed" ? "danger" : item.state === "dismissed" || item.state === "snoozed" ? "neutral" : "warning"}>{item.stateLabel}</Pill>
      </div>

      {waiting && item.lane === "release_notes" ? (
        <div className="mt-3 grid gap-3">
          {item.candidates.length === 0 ? <p className="text-ink-muted">Nothing was found. Enter the address if you know it, or say this company does not publish release notes.</p> : (
            <ul className="grid gap-2">
              {item.candidates.map((candidate) => (
                <li key={candidate.url} className="rounded border border-line p-2">
                  <a href={candidate.url} target="_blank" rel="noreferrer" className="break-all text-brand-ink underline">{candidate.url}</a>
                  <p className="mt-1 text-xs text-ink-muted">{TIER_LABEL[candidate.tier] ?? candidate.tier}{candidate.identity === "ambiguous" ? " · check this is the right company" : ""}{candidate.identity === "unread" ? " · could not be opened just now" : ""}</p>
                  {candidate.snippet ? <p className="mt-1 text-xs">{candidate.snippet}</p> : null}
                  <p className="mt-1 text-xs text-ink-muted">{candidate.reasons.slice(0, 3).join(" · ")}</p>
                  <div className="mt-2"><Button disabled={busy !== null} onClick={() => void confirm(candidate.url)}>{busy === `confirm:${candidate.url}` ? "Saving…" : "This is right, check it monthly"}</Button></div>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-64 flex-1 gap-1 text-xs">Or enter the address
              <input className="rounded border border-line bg-surface p-2 text-sm text-ink" value={manual} onChange={(event) => setManual(event.target.value)} placeholder="https://example.com/release-notes" />
            </label>
            <Button variant="outlined" disabled={!manual.trim() || busy !== null} onClick={() => void confirm(manual.trim())}>Use this address</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outlined" disabled={busy !== null} onClick={() => void search()}>{busy === "search" ? "Searching…" : "Search again"}</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => void person("dismiss", "not_published")}>No release notes published</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => void person("dismiss", "excluded_by_user")}>Leave this out for now</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => void person("snooze")}>Ask me later</Button>
          </div>
        </div>
      ) : null}

      {item.state === "monitoring" && item.monitoredUrl ? <p className="mt-2 break-all text-ink-muted">Checked monthly: {item.monitoredUrl}</p> : null}
      {item.state === "dismissed" ? <p className="mt-2 text-ink-muted">{item.dismissedReason === "not_published" ? "This company does not publish this." : "Left out by you."} It no longer counts as a gap.</p> : null}
      {item.state === "failed" ? <p className="mt-2 text-danger">The search did not complete. Nothing was saved.</p> : null}

      {!waiting && item.state !== "monitoring" ? (
        <div className="mt-2 flex gap-2">
          {item.state === "failed" ? <Button variant="outlined" disabled={busy !== null} onClick={() => void person("retry").then(search)}>Try again</Button> : null}
          {item.state !== "failed" ? <Button variant="outlined" disabled={busy !== null} onClick={() => void person("reopen")}>Reopen</Button> : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-danger">{error}</p> : null}
    </li>
  );
}
