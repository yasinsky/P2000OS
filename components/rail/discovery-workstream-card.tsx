"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Pill } from "./primitives";
import { DiscoveryKitPanel } from "./discovery-kit-panel";
import { WorkingContextLink } from "./working-context-link";
import type { DiscoveryState } from "../../lib/competitive-intelligence/discovery/lifecycle";

const BASE = "/api/v1/competitive-intelligence/discovery";

export interface CardCandidate {
  url: string; label: string; tier: string; score: number; reasons: string[]; snippet?: string; identity?: string;
  /** A look-alike decided against earlier: shown so the decision can be taken back. */
  remembered?: boolean;
  /** Customer cases: stories listed in the directory, and a few of their titles. */
  stories?: number; paginated?: boolean; samples?: string[]; firstCollected?: number;
  /** Gated downloads. */
  title?: string; assetType?: string; assetTypeLabel?: string; gate?: "direct" | "form" | "unknown"; landingUrl?: string | null;
  status?: "saved" | "needs_manual"; failure?: string;
}
export interface CardWorkstream {
  id: string; companyId: string; companyName: string; lane: string; laneLabel: string; state: DiscoveryState; stateLabel: string;
  candidates: CardCandidate[]; chosen: CardCandidate[]; dismissedReason: string | null; monitoredUrl: string | null;
  survey: CardSurvey | null;
  staleReason: string | null;
  /** The company's name is already marked as shared with other organisations. */
  nameShared?: boolean;
}
export interface CardSurvey { gated: number; unclear: number; open: number; byTypeLabels: string; pagesRead: number; capped: boolean }
const SHOWN_FIRST = 3;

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
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);

  async function act(label: string, work: () => Promise<unknown>) {
    setBusy(label); setError(null);
    try { await work(); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "The request could not be completed."); }
    finally { setBusy(null); }
  }
  const person = (action: string, reason?: string) => act(action, () => post(`/workstreams/${encodeURIComponent(item.id)}`, { action, reason }));
  const laneBase = item.lane === "customer_cases" ? "/customer-cases" : "/release-notes";
  const confirm = (url: string) => act(`confirm:${url}`, () => post(`${laneBase}/confirm`, { workstreamId: item.id, url }));
  const lookalike = (url: string, action: "reject" | "restore") => act(`${action}:${url}`, () => post("/release-notes/lookalike", { workstreamId: item.id, url, action }));
  const markShared = () => act("shared", async () => {
    const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(item.companyId)}/identity`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ nameShared: true }) });
    if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The name could not be marked as shared.");
  });
  const search = () => act("search", () => post(laneBase, { companyId: item.companyId, refresh: true }));
  const searchDownloads = () => act("search", () => post("/gated-downloads", { companyId: item.companyId, refresh: true }));
  const choose = () => act("choose", () => post("/gated-downloads/choose", { workstreamId: item.id, urls: [...picked] }));
  const toggle = (url: string) => setPicked((current) => { const next = new Set(current); if (next.has(url)) next.delete(url); else if (next.size < 3) next.add(url); return next; });

  const waiting = item.state === "awaiting_confirm";
  return (
    <li id={`workstream-${item.id}`} className="scroll-mt-24 rounded border border-line bg-surface p-3 text-sm" data-workstream={item.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p><strong>{item.companyName}</strong> <span className="text-ink-muted">· {item.laneLabel}</span></p>
        <Pill tone={item.state === "monitoring" || item.state === "done" ? "success" : item.state === "failed" ? "danger" : item.state === "dismissed" || item.state === "snoozed" ? "neutral" : "warning"}>{item.stateLabel}</Pill>
      </div>

      {waiting && (item.lane === "release_notes" || item.lane === "customer_cases") ? (
        <div className="mt-3 grid gap-3">
          {item.candidates.every((candidate) => candidate.identity === "lookalike") ? <p className="text-ink-muted">{item.lane === "customer_cases" ? "No page listing customer stories was found. Enter the address if you know it, or say this company does not publish customer stories." : "Nothing was found. Enter the address if you know it, or say this company does not publish release notes."}</p> : (
            <ul className="grid gap-2">
              {item.candidates.filter((candidate) => candidate.identity !== "lookalike").map((candidate) => (
                <li key={candidate.url} className="rounded border border-line p-2">
                  <a href={candidate.url} target="_blank" rel="noreferrer" className="break-all text-brand-ink underline">{candidate.url}</a>
                  <p className="mt-1 text-xs text-ink-muted">{TIER_LABEL[candidate.tier] ?? candidate.tier}{candidate.identity === "ambiguous" ? " · check this is the right company" : ""}{candidate.identity === "unread" ? " · could not be opened just now" : ""}</p>
                  {candidate.snippet ? <p className="mt-1 text-xs">{candidate.snippet}</p> : null}
                  {candidate.stories ? <p className="mt-1 text-xs">{candidate.stories}{candidate.paginated ? "+" : ""} customer stories listed{candidate.samples?.length ? `, such as ${candidate.samples.join("; ")}` : ""}.</p> : null}
                  <p className="mt-1 text-xs text-ink-muted">{candidate.reasons.slice(0, 3).join(" · ")}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {/* A page that could not be read has not been checked: it is never the suggested answer, only a deliberate one. */}
                    <Button variant={candidate.identity === "unread" ? "outlined" : "filled"} disabled={busy !== null} onClick={() => void confirm(candidate.url)}>{busy === `confirm:${candidate.url}` ? "Saving…" : candidate.identity === "unread" ? "I checked it, use it" : item.lane === "customer_cases" ? "This is right, collect and check monthly" : "This is right, check it monthly"}</Button>
                    {item.lane === "release_notes" ? <Button variant="text" disabled={busy !== null} onClick={() => void lookalike(candidate.url, "reject")}>{busy === `reject:${candidate.url}` ? "Remembering…" : "This is another organisation"}</Button> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {item.candidates.some((candidate) => candidate.identity === "lookalike") ? (
            <details className="rounded border border-line p-2">
              <summary className="cursor-pointer text-xs text-ink-muted">Looks like another organisation · {item.candidates.filter((candidate) => candidate.identity === "lookalike").length}{item.lane === "release_notes" && !item.nameShared ? " · the name may be shared" : ""}</summary>
              <ul className="mt-2 grid gap-2">
                {item.candidates.filter((candidate) => candidate.identity === "lookalike").map((candidate) => (
                  <li key={candidate.url} className="text-xs">
                    <a href={candidate.url} target="_blank" rel="noreferrer" className="break-all text-brand-ink underline">{candidate.url}</a>
                    <p className="mt-1 text-ink-muted">{candidate.reasons.slice(-1)[0] ?? "Looks like another organisation"}{candidate.remembered ? " · remembered, not offered again" : ""}</p>
                    <Button variant="text" disabled={busy !== null} onClick={() => void lookalike(candidate.url, "restore")}>{busy === `restore:${candidate.url}` ? "Putting back…" : "This is ours after all"}</Button>
                  </li>
                ))}
              </ul>
              {item.lane === "release_notes" && !item.nameShared ? (
                <div className="mt-2 border-t border-line pt-2 text-xs">
                  <p className="text-ink-muted">Another organisation uses the name {item.companyName}. Marking the name as shared means a match by name alone is no longer enough: files, emails and mentions then also need one of its domains, and a page elsewhere is never confirmed without you.</p>
                  <Button variant="text" disabled={busy !== null} onClick={() => void markShared()}>{busy === "shared" ? "Saving…" : "Mark the name as shared"}</Button>
                </div>
              ) : null}
            </details>
          ) : null}
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-64 flex-1 gap-1 text-xs">Or enter the address
              <input className="rounded border border-line bg-surface p-2 text-sm text-ink" value={manual} onChange={(event) => setManual(event.target.value)} placeholder="https://example.com/release-notes" />
            </label>
            <Button variant="outlined" disabled={!manual.trim() || busy !== null} onClick={() => void confirm(manual.trim())}>Use this address</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outlined" disabled={busy !== null} onClick={() => void search()}>{busy === "search" ? "Searching…" : "Search again"}</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => void person("dismiss", "not_published")}>{item.lane === "customer_cases" ? "No customer stories published" : "No release notes published"}</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => void person("dismiss", "excluded_by_user")}>Leave this out for now</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => void person("snooze")}>Ask me later</Button>
          </div>
        </div>
      ) : null}

      {waiting && item.lane === "gated_downloads" ? (
        <div className="mt-3 grid gap-3">
          {item.candidates.length === 0 ? <p className="text-ink-muted">No downloads that ask for an email were found on the customer and resource pages. Some sites show their downloads only in banners or pop-ups that cannot be read automatically.</p> : (
            <>
              {item.survey ? (
                <p className="text-xs text-ink-muted">
                  {item.survey.gated} download{item.survey.gated === 1 ? "" : "s"} ask for a business email{item.survey.byTypeLabels ? ` (${item.survey.byTypeLabels})` : ""}
                  {item.survey.unclear ? `, ${item.survey.unclear} more could not be checked` : ""}
                  {item.survey.open ? `. ${item.survey.open} open file${item.survey.open === 1 ? " was" : "s were"} left out because ${item.survey.open === 1 ? "it needs" : "they need"} no sign-up` : ""}.
                  {item.survey.capped ? " The site has more pages than were read, so there may be more." : ""} Read {item.survey.pagesRead} page{item.survey.pagesRead === 1 ? "" : "s"}.
                </p>
              ) : null}
              <p className="text-xs text-ink-muted">Ranked by what you follow, what your evidence is missing and how early in the buying process they land. Pick up to three; each needs you to request it with a business email.</p>
              <ul className="grid gap-2">
                {(showAll ? item.candidates : item.candidates.slice(0, SHOWN_FIRST)).map((candidate) => (
                  <li key={candidate.url} className="rounded border border-line p-2">
                    <label className="flex items-start gap-2">
                      <input type="checkbox" className="mt-1" checked={picked.has(candidate.url)} onChange={() => toggle(candidate.url)} disabled={busy !== null || (!picked.has(candidate.url) && picked.size >= 3)} />
                      <span className="grid gap-1">
                        <span className="font-medium">{candidate.title}</span>
                        <a href={candidate.landingUrl ?? candidate.url} target="_blank" rel="noreferrer" className="break-all text-xs text-brand-ink underline">{candidate.landingUrl ?? candidate.url}</a>
                        <span className="flex flex-wrap gap-1"><Pill tone="info">{candidate.assetTypeLabel ?? candidate.assetType}</Pill><Pill tone={candidate.gate === "form" ? "warning" : "neutral"}>{candidate.gate === "form" ? "Asks for a business email" : candidate.gate === "direct" ? "Open file" : "Email requirement unclear"}</Pill></span>
                        <span className="text-xs text-ink-muted">{candidate.reasons.filter((reason) => reason !== "Asks for a business email").slice(0, 3).join(" · ")}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              {item.candidates.length > SHOWN_FIRST ? <div><Button variant="text" onClick={() => setShowAll((value) => !value)}>{showAll ? "Show only the top three" : `Show ${item.candidates.length - SHOWN_FIRST} more`}</Button></div> : null}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {item.candidates.length ? <Button disabled={busy !== null || picked.size === 0} onClick={() => void choose()}>{busy === "choose" ? "Working…" : `Get ${picked.size || ""} selected`.replace("  ", " ")}</Button> : null}
            <Button variant="outlined" disabled={busy !== null} onClick={() => void searchDownloads()}>{busy === "search" ? "Looking…" : "Look again"}</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => void person("dismiss", "not_published")}>No downloadable content</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => void person("dismiss", "excluded_by_user")}>Leave this out for now</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => void person("snooze")}>Ask me later</Button>
          </div>
        </div>
      ) : null}

      {(item.state === "awaiting_manual" || item.state === "awaiting_file" || item.state === "done") && item.lane === "gated_downloads" ? (
        <ul className="mt-3 grid gap-2">
          {item.chosen.map((asset) => (
            <li key={asset.url} className="rounded border border-line p-2">
              <span className="font-medium">{asset.title}</span>
              <p className="mt-1 text-xs text-ink-muted">{asset.status === "saved" ? "Saved to the Dataset." : asset.failure ? `Could not be saved: ${asset.failure}` : "Waiting for you to request it with a business email."}</p>
              {asset.status !== "saved" ? <a href={asset.landingUrl ?? asset.url} target="_blank" rel="noreferrer" className="break-all text-xs text-brand-ink underline">{asset.landingUrl ?? asset.url}</a> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {item.state === "monitoring" && item.monitoredUrl ? <p className="mt-2 break-all text-ink-muted">Checked monthly: {item.monitoredUrl}</p> : null}
      {item.state === "monitoring" && item.lane === "customer_cases" && typeof item.chosen[0]?.firstCollected === "number" ? <p className="mt-1 text-xs text-ink-muted">{item.chosen[0].firstCollected > 0 ? `${item.chosen[0].firstCollected} stories were collected. The next ones are collected monthly.` : "No stories could be collected yet. It will be tried again monthly."} <WorkingContextLink href={`/competitive-intelligence/customer-stories?company=${encodeURIComponent(item.companyId)}`} className="text-brand-ink underline">View stories</WorkingContextLink></p> : null}
      {item.state === "dismissed" ? <p className="mt-2 text-ink-muted">{item.dismissedReason === "not_published" ? "This company does not publish this." : "Left out by you."} It no longer counts as a gap.</p> : null}
      {item.state === "stale" ? <p className="mt-2 text-warning">{item.staleReason} Reopen it to decide again, or leave it out.</p> : null}
      {item.state === "stale" ? <div className="mt-2"><Button variant="text" disabled={busy !== null} onClick={() => void person("dismiss", "excluded_by_user")}>Leave this out</Button></div> : null}
      {item.state === "failed" ? <p className="mt-2 text-danger">The search did not complete. Nothing was saved.</p> : null}

      {(item.state === "awaiting_manual" || item.state === "awaiting_file") && item.lane === "gated_downloads" ? (
        <DiscoveryKitPanel workstreamId={item.id} pages={item.chosen.filter((asset) => asset.status !== "saved").map((asset) => ({ title: asset.title ?? asset.url, url: asset.landingUrl ?? asset.url }))} />
      ) : null}

      {item.state === "awaiting_manual" || item.state === "awaiting_file" ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="text" disabled={busy !== null} onClick={() => void person("dismiss", "excluded_by_user")}>Leave this out</Button>
          <Button variant="text" disabled={busy !== null} onClick={() => void person("snooze")}>Ask me later</Button>
        </div>
      ) : null}

      {!waiting && item.state !== "monitoring" && item.state !== "awaiting_manual" && item.state !== "awaiting_file" ? (
        <div className="mt-2 flex gap-2">
          {item.state === "failed" ? <Button variant="outlined" disabled={busy !== null} onClick={() => void person("retry").then(search)}>Try again</Button> : null}
          {item.state !== "failed" ? <Button variant="outlined" disabled={busy !== null} onClick={() => void person("reopen")}>Reopen</Button> : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-danger">{error}</p> : null}
    </li>
  );
}
