"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { browserSessionStore } from "../../lib/ask-session";
import { Button, type ButtonVariant } from "./primitives";

type Outcome = { status: "not_started" | "running" | "stale" | "failed" | "succeeded"; message: string; version?: number; noMaterialChange?: boolean };

const storageKey = (companyId: string) => `compose-dossier:v1:${companyId}`;
const readId = (companyId: string) => { try { return browserSessionStore()?.getItem(storageKey(companyId)) ?? null; } catch { return null; } };
const clearId = (companyId: string) => { try { browserSessionStore()?.removeItem(storageKey(companyId)); } catch { /* nothing to clear */ } };
const saveId = (companyId: string, id: string) => { try { browserSessionStore()?.setItem(storageKey(companyId), id); } catch { /* recovery is best-effort and disclosed by the server result */ } };

// Composes a new dossier version (a dossier_composition operation) and opens it.
// The request reference is saved before the POST, so a lost response or a refresh
// retrieves the saved outcome instead of composing a second version.
export function ComposeDossierButton({ companyId, label = "Compose dossier", variant = "filled" }: { companyId: string; label?: string; variant?: ButtonVariant }) {
  const router = useRouter();
  const base = `/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}/dossiers`;
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const status = useCallback(async (id: string): Promise<Outcome | null> => {
    try {
      const response = await fetch(`${base}?requestId=${encodeURIComponent(id)}`, { cache: "no-store" });
      return response.ok ? await response.json() as Outcome : null;
    } catch { return null; }
  }, [base]);

  // Watching a saved request: read its status now, and again every five seconds while it runs.
  const [watch, setWatch] = useState<string | null>(null);
  useEffect(() => {
    const id = watch ?? readId(companyId);
    if (!id) return;
    let live = true;
    const tick = async () => {
      const result = await status(id);
      if (!live) return;
      if (!result) { setOutcome({ status: "failed", message: "The saved composition status could not be read. Earlier versions are unchanged." }); return; }
      if (result.status === "not_started") { setOutcome(null); return; }
      setOutcome(result);
      if (result.status === "running") timer.current = setTimeout(() => void tick(), 5000);
      else router.refresh();
    };
    void tick();
    return () => { live = false; if (timer.current) clearTimeout(timer.current); };
  }, [watch, companyId, status, router]);

  async function compose() {
    setPending(true);
    setOutcome(null);
    try {
      let id = readId(companyId);
      const prior = id ? await status(id) : null;
      if (id && prior?.status === "running") { setOutcome(prior); setWatch(id); return; }
      // Reuse the reference only when the server never saw it (a lost request); otherwise this is a new composition.
      if (!id || prior?.status !== "not_started") id = crypto.randomUUID();
      saveId(companyId, id);
      let result: Outcome | null = null;
      try {
        const response = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId: id }) });
        const body = await response.json() as Partial<Outcome> & { error?: string };
        if (!response.ok) { setOutcome({ status: "failed", message: body.error ?? "The dossier could not be composed." }); return; }
        if (body.status === "running") { setOutcome({ status: "running", message: body.message ?? "" }); setWatch(id); return; }
        if (body.status !== "succeeded") { setOutcome({ status: body.status ?? "failed", message: body.message ?? "The dossier could not be composed." }); return; }
        result = { status: "succeeded", message: "", version: body.version, noMaterialChange: body.noMaterialChange };
      } catch {
        // The response was lost: ask the server what happened instead of guessing.
        const recovered = await status(id);
        if (!recovered || recovered.status === "not_started") { setOutcome({ status: "failed", message: "The request did not complete and nothing was saved. Try again." }); return; }
        setOutcome(recovered);
        if (recovered.status === "running") setWatch(id);
        return;
      }
      if (!result.version) { setOutcome({ status: "failed", message: "The dossier could not be composed." }); return; }
      clearId(companyId); // the version itself is now the durable result
      router.push(`/competitive-intelligence/companies/${encodeURIComponent(companyId)}?tab=dossier&version=${result.version}`);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  const failed = outcome && (outcome.status === "failed" || outcome.status === "stale");
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button variant={variant} disabled={pending || outcome?.status === "running"} onClick={() => void compose()}>{pending ? "Composing…" : outcome?.status === "running" ? "Composing, checking status…" : failed ? "Compose again" : label}</Button>
      <span role="status" aria-live="polite" className={`text-xs ${failed ? "text-danger" : ""}`}>
        {outcome?.status === "succeeded" && outcome.version
          ? <>Version {outcome.version} is ready{outcome.noMaterialChange ? ", with no material change since the previous version" : ""}. <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/companies/${encodeURIComponent(companyId)}?tab=dossier&version=${outcome.version}`}>Open version {outcome.version}</Link></>
          : outcome?.status === "running" ? "Composition is running. This page checks every five seconds." : outcome?.message ?? ""}
      </span>
    </span>
  );
}
