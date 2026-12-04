"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Pill, type PillTone } from "./primitives";
import { LOAD_FAILED_MESSAGE, LostResponseError, ensureOk, failureMessage, requestJson } from "../../lib/action-recovery";

const BASE = "/api/v1/competitive-intelligence/doc-discovery";
const field = "rounded border border-line bg-surface p-2 text-sm text-ink";

interface Page { id: string; url: string; origin: string; whySelected: string; approved: boolean; collectionStatus: string; safeErrorCode: string | null; transport: string | null }
interface Quote { evidenceId: string; quote: string }
interface Hypothesis { id: string; origin: "ai" | "manual" | "deterministic"; statement: string; confirmIf: string; refuteIf: string; state: string; expectedStage: string | null }
interface Verdict { verdict: string; statedVerdict: string; confidence: number; quotes: { confirm: Quote[]; refute: Quote[] }; rationale: string; rejections: Array<{ code: string; detail: string }> }
interface Snapshot { id: string; rootUrl: string; transport: string; structureSource: string; nodeCount: number; completeness: string; completenessReason: string; createdAt: string }
interface Overview {
  snapshots: Snapshot[];
  hypotheses: Array<{ hypothesis: Hypothesis; pages: Page[]; verdict: Verdict | null }>;
  gaps: { coverage: string | null; documentedNotMarketed: Array<{ title: string; reason: string }>; marketedNotDocumented: Array<{ offeringId: string; reason: string }>; unmappedCount: number };
}

const STATE_TONE: Record<string, PillTone> = { proposed: "info", approved: "info", testing: "info", strong: "success", weak: "warning", refuted: "danger", inconclusive: "neutral", accepted: "success", rejected: "neutral", expired: "neutral" };
const ORIGIN_LABEL = { ai: "AI inference", manual: "Added manually", deterministic: "Deterministic (no AI model)" } as const;

async function call(path: string, method: string, body?: unknown) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the panel reads loosely shaped server data
    return ensureOk(await requestJson<any>(`${BASE}${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), "The request could not be completed.");
  } catch (error) {
    if (method === "GET" && error instanceof LostResponseError) throw new Error(LOAD_FAILED_MESSAGE);
    throw error;
  }
}

export function DocDiscoveryPanel({ companyId, defaultRoot, active }: { companyId: string; defaultRoot: string; active: boolean }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [root, setRoot] = useState(defaultRoot);
  const [force, setForce] = useState(false);
  const [links, setLinks] = useState("");
  const [linkMode, setLinkMode] = useState<"single_page" | "structure_root">("single_page");
  const [notice, setNotice] = useState<string | null>(null);
  const [failures, setFailures] = useState<Array<{ url: string; reason: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manualPrompt, setManualPrompt] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setOverview(await call(`/runs?companyId=${encodeURIComponent(companyId)}`, "GET")); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : "Documentation data could not be loaded."); }
  }, [companyId]);
  useEffect(() => {
    let cancelled = false;
    call(`/runs?companyId=${encodeURIComponent(companyId)}`, "GET").then((data) => { if (!cancelled) setOverview(data); }, (e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Documentation data could not be loaded."); });
    return () => { cancelled = true; };
  }, [companyId]);

  async function act(label: string, work: () => Promise<void>) {
    setBusy(label); setError(null); setNotice(null);
    // The overview is reloaded afterwards in every case, so a lost answer or a conflict shows what was saved.
    try { await work(); } catch (e) { setError(failureMessage(e, "The request could not be completed.")); } finally { setBusy(null); await load(); }
  }

  const run = (refresh: boolean) => act(refresh ? "refresh" : "run", async () => {
    const data = await call("/runs", "POST", { companyId, rootUrl: root, force, refresh });
    const snapshot = data.snapshot?.snapshot ?? data.snapshot;
    setManualPrompt(data.snapshot?.manualFeedPrompt?.reason ?? null);
    const read = data.read;
    setNotice(read?.status === "no_changes" ? "No structural changes since the previous snapshot." : snapshot ? `Mapped ${snapshot.nodeCount} pages (${snapshot.completeness}).${read ? ` ${read.hypotheses.length} ${read.mode === "deterministic" ? "deterministic candidate set" : "hypotheses"} to review.` : ""}` : "Done.");
  });

  const feed = () => act("links", async () => {
    const parsed = links.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => { const [url, ...note] = line.split("|"); return { url: url.trim(), note: note.join("|").trim() || null }; });
    const data = await call("/manual-links", "POST", { companyId, links: parsed, mode: linkMode });
    setFailures(data.failed ?? []);
    setNotice(`${data.accepted.length} link${data.accepted.length === 1 ? "" : "s"} accepted${data.failed?.length ? `, ${data.failed.length} failed` : ""}.`);
    if (!data.failed?.length) setLinks("");
  });

  if (!active) return <p className="text-sm text-ink-muted">Archived companies are read-only.</p>;
  const latest = overview?.snapshots[0] ?? null;

  return (
    <div className="grid gap-4">
      <Card title="Map a documentation root">
        <p className="mb-3 text-sm text-ink-muted">Captures the structure of a help center or documentation area (titles and hierarchy only), asks AI which parts explain how the product works, and proposes hypotheses. Nothing is collected until you approve it. The capture tool is chosen in Dataset → Sources.</p>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="grid min-w-72 flex-1 gap-1">Documentation root URL<input className={field} value={root} onChange={(e) => setRoot(e.target.value)} placeholder="https://support.example.com/help" /></label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />Force a new snapshot (within 24h)</label>
          <Button disabled={!root || busy !== null} onClick={() => run(false)}>{busy === "run" ? "Mapping…" : "Map and read"}</Button>
          <Button variant="outlined" disabled={!root || busy !== null || !latest} onClick={() => run(true)}>{busy === "refresh" ? "Refreshing…" : "Refresh (diff)"}</Button>
        </div>
        <p role="status" className={notice ? "mt-3 text-sm text-ink" : "sr-only"}>{notice}</p>
        <p role="alert" className={error ? "mt-3 text-sm text-danger" : "sr-only"}>{error}</p>
        {latest ? (
          <p className="mt-3 text-sm text-ink-muted">Latest snapshot: <Pill tone={latest.completeness === "complete" ? "success" : latest.completeness === "truncated" ? "warning" : "danger"}>{latest.completeness}</Pill> {latest.nodeCount} pages via {latest.transport} ({latest.structureSource}), {new Date(latest.createdAt).toISOString().slice(0, 16).replace("T", " ")} UTC. {latest.completenessReason}</p>
        ) : null}
      </Card>

      <Card title="Manual links">
        {manualPrompt || (latest && (latest.completeness === "insufficient" || latest.completeness === "blocked")) ? (
          <p role="status" className="mb-2 text-sm font-medium text-warning">Mapping returned nothing valid: {manualPrompt ?? latest?.completenessReason} Add the pages you want below.</p>
        ) : null}
        <p className="mb-2 text-sm text-ink-muted">One URL per line (up to 25), optionally followed by <code>| why it matters</code>. A single page goes to approval as a candidate; a structure root is mapped as a new root. Works without an AI model.</p>
        <textarea className={`${field} h-28 w-full`} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://support.example.com/help/consolidation | How eliminations work" aria-label="Manual links" />
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">Mode<select className={field} value={linkMode} onChange={(e) => setLinkMode(e.target.value as "single_page" | "structure_root")}><option value="single_page">Single page</option><option value="structure_root">Structure root</option></select></label>
          <Button disabled={!links.trim() || busy !== null} onClick={feed}>{busy === "links" ? "Checking…" : "Add links"}</Button>
        </div>
        {failures.length ? <ul className="mt-3 list-disc pl-5 text-sm text-danger">{failures.map((f) => <li key={f.url}>{f.url}: {f.reason}</li>)}</ul> : null}
      </Card>

      {overview && (overview.gaps.documentedNotMarketed.length || overview.gaps.marketedNotDocumented.length || overview.gaps.coverage) ? (
        <Card title="Mapping gaps (AI inference)">
          {overview.gaps.coverage ? <p className="mb-2 text-sm text-ink-muted">Coverage: {overview.gaps.coverage}</p> : null}
          <div className="grid gap-3 text-sm md:grid-cols-2">
            <div><strong>Documented, not marketed</strong><ul className="list-disc pl-5">{overview.gaps.documentedNotMarketed.map((g, i) => <li key={i}>{g.title}: {g.reason}</li>)}{!overview.gaps.documentedNotMarketed.length ? <li className="list-none text-ink-muted">None found</li> : null}</ul></div>
            <div><strong>Marketed, not documented</strong><ul className="list-disc pl-5">{overview.gaps.marketedNotDocumented.map((g, i) => <li key={i}>{g.offeringId}: {g.reason}</li>)}{!overview.gaps.marketedNotDocumented.length ? <li className="list-none text-ink-muted">None found</li> : null}</ul></div>
          </div>
          <p className="mt-2 text-xs text-ink-muted">{overview.gaps.unmappedCount} pages remain unmapped and visible in the snapshot.</p>
        </Card>
      ) : null}

      <Card title={`Hypotheses and candidate pages${overview ? ` (${overview.hypotheses.length})` : ""}`}>
        {!overview ? <p className="text-sm text-ink-muted">Loading…</p> : overview.hypotheses.length === 0 ? <p className="text-sm text-ink-muted">No hypotheses yet. Map a root or add links.</p> : (
          <div className="grid gap-4">{overview.hypotheses.map((item) => <HypothesisCard key={item.hypothesis.id} item={item} busy={busy} act={act} setNotice={setNotice} />)}</div>
        )}
      </Card>
    </div>
  );
}

function HypothesisCard({ item, busy, act, setNotice }: { item: Overview["hypotheses"][number]; busy: string | null; act: (label: string, work: () => Promise<void>) => Promise<void>; setNotice: (value: string | null) => void }) {
  const { hypothesis: h, pages, verdict } = item;
  const [removed, setRemoved] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<"collect_once" | "monitored">("collect_once");
  const post = (body: Record<string, unknown>) => call(`/hypotheses/${h.id}`, "POST", body);
  const disabled = busy !== null;
  return (
    <article className="rounded border border-line p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2"><Pill tone={STATE_TONE[h.state] ?? "neutral"}>{h.state}</Pill><Pill>{ORIGIN_LABEL[h.origin]}</Pill></div>
      <p className="mt-2 font-medium text-ink">{h.statement}</p>
      {h.confirmIf ? <p className="mt-1 text-ink-muted">Confirmed if: {h.confirmIf} · Refuted if: {h.refuteIf}</p> : null}
      <ul className="mt-2 grid gap-1">
        {pages.map((page) => (
          <li key={page.id} className="flex flex-wrap items-start gap-2">
            {h.state === "proposed" ? <input type="checkbox" aria-label={`Keep ${page.url}`} checked={!removed.includes(page.id)} onChange={(e) => setRemoved(e.target.checked ? removed.filter((id) => id !== page.id) : [...removed, page.id])} /> : null}
            <span><a className="text-link" href={page.url} target="_blank" rel="noreferrer">{page.url}</a> <span className="text-ink-muted">— {page.whySelected} {page.collectionStatus !== "pending" ? `· ${page.collectionStatus}${page.transport ? ` via ${page.transport}` : ""}${page.safeErrorCode ? ` (${page.safeErrorCode})` : ""}` : ""}</span></span>
          </li>
        ))}
      </ul>
      {verdict ? (
        <div className="mt-3 rounded bg-subtle p-2">
          <p><strong>Verdict: {verdict.verdict}</strong> ({verdict.confidence}%){verdict.statedVerdict !== verdict.verdict ? ` — model said ${verdict.statedVerdict}, downgraded because the quotes did not support it` : ""}. {verdict.rationale}</p>
          {verdict.quotes.confirm.map((q, i) => <blockquote key={`c${i}`} className="mt-1 border-l-2 border-success pl-2">“{q.quote}”</blockquote>)}
          {verdict.quotes.refute.map((q, i) => <blockquote key={`r${i}`} className="mt-1 border-l-2 border-danger pl-2">“{q.quote}”</blockquote>)}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {h.state === "proposed" ? <Button disabled={disabled} onClick={() => act("approve", async () => { const r = await post({ action: "approve", removePageIds: removed }); setNotice(`${r.approvedPages} page(s) approved. Nothing was collected yet.`); })}>Approve pages</Button> : null}
        {h.state === "approved" ? <Button disabled={disabled} onClick={() => act("collect", async () => { const r = await post({ action: "collect" }); setNotice(`${r.collected} page(s) collected.`); })}>{busy === "collect" ? "Collecting…" : "Collect approved pages"}</Button> : null}
        {h.state === "testing" && h.confirmIf ? <Button disabled={disabled} onClick={() => act("test", async () => { const r = await post({ action: "test" }); setNotice(r.status === "unresolved" ? `No verdict: ${r.reason}` : `Verdict: ${r.verdict.verdict}.`); })}>{busy === "test" ? "Testing…" : "Test hypothesis"}</Button> : null}
        {["strong", "weak", "inconclusive"].includes(h.state) ? (
          <>
            <select className={field} value={mode} onChange={(e) => setMode(e.target.value as "collect_once" | "monitored")} aria-label="Register as"><option value="collect_once">Register: collect once</option><option value="monitored">Register: monitored</option></select>
            <Button disabled={disabled} onClick={() => act("accept", async () => { const r = await post({ action: "review", decision: "accept", mode }); setNotice(`Accepted; ${r.registered} source(s) registered. Knowledge candidates await review in the profile queue.`); })}>Accept</Button>
          </>
        ) : null}
        {!["accepted", "rejected", "expired"].includes(h.state) ? (
          <>
            <input className={`${field} min-w-48`} placeholder="Reason to reject" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason to reject" />
            <Button variant="outlined" disabled={disabled || !reason.trim()} onClick={() => act("reject", async () => { await post({ action: "review", decision: "reject", reason }); setNotice("Rejected; the reason is kept."); })}>Reject</Button>
          </>
        ) : null}
      </div>
    </article>
  );
}
