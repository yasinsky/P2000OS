"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { browserSessionStore } from "../../lib/ask-session";
import { chooseRequestId, savedRequestStore } from "../../lib/saved-request";
import { Button, type ButtonVariant } from "./primitives";
import { useRequestWatch } from "./use-request-watch";

type Outcome = { status: "not_started" | "running" | "stale" | "failed" | "succeeded"; message: string; version?: number; noMaterialChange?: boolean };

const saved = savedRequestStore("compose-dossier:v1:", browserSessionStore);

// Composes a new dossier version (a dossier_composition operation) and opens it.
// The request reference is saved before the POST, so a lost response or a refresh
// retrieves the saved outcome instead of composing a second version.
export function ComposeDossierButton({ companyId, label = "Compose dossier", variant = "filled" }: { companyId: string; label?: string; variant?: ButtonVariant }) {
  const router = useRouter();
  const base = `/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}/dossiers`;
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const status = useCallback(async (id: string): Promise<Outcome | null> => {
    try {
      const response = await fetch(`${base}?requestId=${encodeURIComponent(id)}`, { cache: "no-store" });
      return response.ok ? await response.json() as Outcome : null;
    } catch { return null; }
  }, [base]);

  // Watching a saved request: its status is read now (so a refresh recovers it) and while it runs.
  const watch = useRequestWatch<Outcome>({
    key: companyId, readStored: () => saved.read(companyId), fetchStatus: status,
    onStatus: (result) => setOutcome(!result ? { status: "failed", message: "The saved composition status could not be read. Earlier versions are unchanged." } : result.status === "not_started" ? null : result),
    onSettled: () => router.refresh(),
  });

  async function compose() {
    setPending(true);
    setOutcome(null);
    try {
      const previous = saved.read(companyId);
      const prior = previous ? await status(previous) : null;
      if (previous && prior?.status === "running") { setOutcome(prior); watch(previous); return; }
      const id = chooseRequestId(previous, prior?.status, () => crypto.randomUUID());
      saved.save(companyId, id);
      let result: Outcome | null = null;
      try {
        const response = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId: id }) });
        const body = await response.json() as Partial<Outcome> & { error?: string };
        if (!response.ok) { setOutcome({ status: "failed", message: body.error ?? "The dossier could not be composed." }); return; }
        if (body.status === "running") { setOutcome({ status: "running", message: body.message ?? "" }); watch(id); return; }
        if (body.status !== "succeeded") { setOutcome({ status: body.status ?? "failed", message: body.message ?? "The dossier could not be composed." }); return; }
        result = { status: "succeeded", message: "", version: body.version, noMaterialChange: body.noMaterialChange };
      } catch {
        // The response was lost: ask the server what happened instead of guessing.
        const recovered = await status(id);
        if (!recovered || recovered.status === "not_started") { setOutcome({ status: "failed", message: "The request did not complete and nothing was saved. Try again." }); return; }
        setOutcome(recovered);
        if (recovered.status === "running") watch(id);
        return;
      }
      if (!result.version) { setOutcome({ status: "failed", message: "The dossier could not be composed." }); return; }
      saved.clear(companyId); // the version itself is now the durable result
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
