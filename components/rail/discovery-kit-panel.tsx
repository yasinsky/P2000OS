"use client";

import { LOAD_FAILED_MESSAGE, LostResponseError, ensureOk, failureMessage, needsRefresh, requestJson } from "../../lib/action-recovery";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button, Pill } from "./primitives";
import { DiscoveryDropZone } from "./discovery-drop-zone";

const BASE = "/api/v1/competitive-intelligence/discovery/workstreams";

interface Arrival { ingestionId: string; subject: string | null; receivedAt: string; outcome: string; failure?: string; confirmationLink?: { url: string; label: string | null } }
interface Kit { available: boolean; reason?: string; address?: string | null; tagState?: string; expiresAt?: string | null; arrivals?: Arrival[] }

const OUTCOME: Record<string, { label: string; tone: "success" | "warning" | "neutral" | "danger" | "info" }> = {
  new: { label: "Arrived, not read yet", tone: "info" },
  reading: { label: "Still being read", tone: "neutral" },
  saved: { label: "File saved", tone: "success" },
  needs_click: { label: "Click its confirmation link", tone: "warning" },
  file_failed: { label: "File could not be fetched", tone: "danger" },
  failed: { label: "Could not be read", tone: "danger" },
  kept: { label: "Saved, nothing to download", tone: "neutral" },
};

async function call(workstreamId: string, method: "GET" | "POST", body?: unknown) {
  try {
    return ensureOk(await requestJson<Record<string, unknown>>(`${BASE}/${encodeURIComponent(workstreamId)}/kit`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), "The request could not be completed.");
  } catch (error) {
    if (method === "GET" && error instanceof LostResponseError) throw new Error(LOAD_FAILED_MESSAGE);
    throw error;
  }
}

/** The sign-up kit for one workstream: a tagged capture address, the pages to sign up on, and what has arrived. */
export function DiscoveryKitPanel({ workstreamId, pages }: { workstreamId: string; pages: Array<{ title: string; url: string }> }) {
  const router = useRouter();
  const [kit, setKit] = useState<Kit | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [mode, setMode] = useState<"capture" | "own">("capture");

  const load = useCallback(async () => {
    try { setKit(await call(workstreamId, "GET") as unknown as Kit); setError(null); }
    catch (e) { setError({ message: e instanceof Error ? e.message : "The kit could not be loaded.", code: (e as { code?: string }).code }); }
  }, [workstreamId]);
  useEffect(() => {
    let cancelled = false;
    call(workstreamId, "GET").then((data) => { if (!cancelled) setKit(data as unknown as Kit); }, (e) => { if (!cancelled) setError({ message: e instanceof Error ? e.message : "The kit could not be loaded.", code: (e as { code?: string }).code }); });
    return () => { cancelled = true; };
  }, [workstreamId]);

  async function act(label: string, action: "start" | "sync") {
    setBusy(label); setError(null);
    try { await call(workstreamId, "POST", { action }); await load(); router.refresh(); }
    catch (e) {
      setError({ message: failureMessage(e, "The request could not be completed."), code: (e as { code?: string }).code });
      if (needsRefresh(e)) { void load(); router.refresh(); }
    }
    finally { setBusy(null); }
  }
  async function copy(address: string) {
    try { await navigator.clipboard.writeText(address); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  }

  // Members have no capture address: they sign up with their own email and drop what they receive.
  const ownOnly = (kit !== null && !kit.available) || error?.code === "CAPTURE_UNAVAILABLE";
  const own = ownOnly || mode === "own";
  const active = kit?.tagState === "active";
  const pageList = (
    <ul className="mt-1 grid gap-1">{pages.map((page) => <li key={page.url}><a href={page.url} target="_blank" rel="noreferrer" className="break-all text-brand-ink underline">{page.title}</a></li>)}</ul>
  );
  return (
    <div className="mt-3 grid gap-3 rounded border border-line p-3 text-sm" aria-label="Sign-up kit">
      <p className="font-medium">Sign-up kit</p>
      {!kit && !error ? <p className="text-ink-muted">Loading…</p> : null}

      {kit?.available ? (
        <fieldset className="flex flex-wrap gap-4">
          <legend className="sr-only">Which email will you sign up with?</legend>
          <label className="flex items-center gap-2"><input type="radio" name={`mode-${workstreamId}`} checked={mode === "capture"} onChange={() => setMode("capture")} />Workspace capture address</label>
          <label className="flex items-center gap-2"><input type="radio" name={`mode-${workstreamId}`} checked={mode === "own"} onChange={() => setMode("own")} />My own email</label>
        </fieldset>
      ) : null}

      {own && (kit || error) ? (
        <div className="grid gap-3">
          <ol className="grid list-decimal gap-1 pl-5 text-ink-muted">
            <li>Open each page and request the download with your business email:{pageList}</li>
            <li>If the vendor sends a confirmation email, click its link first.</li>
            <li>Drag the email that carries the download into the box below, or upload the file you downloaded. PMM OS keeps the email as received, follows its download link and saves the file as evidence.</li>
          </ol>
          <DiscoveryDropZone workstreamId={workstreamId} />
        </div>
      ) : null}

      {!own && kit?.available && !kit.address ? (
        <div className="grid gap-2">
          <p className="text-ink-muted">Get an address to sign up with. Mail sent to it is saved with this workstream, from any sender, until it expires.</p>
          <div><Button disabled={busy !== null} onClick={() => void act("start", "start")}>{busy === "start" ? "Preparing…" : "Get a sign-up address"}</Button></div>
        </div>
      ) : null}

      {!own && kit?.address ? (
        <div className="grid gap-3">
          <ol className="grid list-decimal gap-1 pl-5 text-ink-muted">
            <li>Open each page and request the download:{pageList}</li>
            <li>Use this as the business email, with your own name and company:</li>
            <li>Come back and check for mail. If a confirmation email arrives, click its link, then check again.</li>
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-subtle px-2 py-1" data-kit-address>{kit.address}</code>
            <Button variant="outlined" onClick={() => void copy(kit.address!)}>{copied ? "Copied" : "Copy"}</Button>
            {!active ? <Pill tone="danger">{kit.tagState === "expired" ? "Expired" : "Closed"}</Pill> : kit.expiresAt ? <span className="text-xs text-ink-muted">Open until {new Date(kit.expiresAt).toISOString().slice(0, 10)}</span> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy !== null} onClick={() => void act("sync", "sync")}>{busy === "sync" ? "Checking…" : "Check for mail"}</Button>
            {!active ? <Button variant="outlined" disabled={busy !== null} onClick={() => void act("start", "start")}>Get a new address</Button> : null}
          </div>
          {kit.arrivals?.length ? (
            <ul className="grid gap-2">
              {kit.arrivals.map((arrival) => {
                const outcome = OUTCOME[arrival.outcome] ?? OUTCOME.kept!;
                return (
                  <li key={arrival.ingestionId} className="rounded border border-line p-2">
                    <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{arrival.subject ?? "(no subject)"}</span><Pill tone={outcome.tone}>{outcome.label}</Pill></div>
                    <p className="text-xs text-ink-muted">{new Date(arrival.receivedAt).toISOString().slice(0, 16).replace("T", " ")} UTC</p>
                    {arrival.confirmationLink ? <a href={arrival.confirmationLink.url} target="_blank" rel="noreferrer" className="mt-1 inline-block break-all text-xs text-brand-ink underline">{arrival.confirmationLink.label ?? "Open the confirmation link"}</a> : null}
                    {arrival.failure ? <p className="mt-1 text-xs text-danger">{arrival.failure}</p> : null}
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-xs text-ink-muted">Nothing has arrived yet. Vendors usually send within a few minutes.</p>}
        </div>
      ) : null}

      {error && !(ownOnly && own) ? (
        <p role="alert" className="text-danger">{error.message}{error.code === "NO_CAPTURE_ADDRESS" ? <> <a href="/email-intake/settings" className="underline">Open capture settings</a></> : null}</p>
      ) : null}
    </div>
  );
}
