"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, type ButtonVariant } from "./primitives";

// Composes a new dossier version (a dossier_composition operation) and opens it.
export function ComposeDossierButton({ companyId, label = "Compose dossier", variant = "filled" }: { companyId: string; label?: string; variant?: ButtonVariant }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function compose() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}/dossiers`, { method: "POST" });
      const result = (await response.json()) as { version?: number; error?: string };
      if (!response.ok || !result.version) throw new Error(result.error ?? "The dossier could not be composed.");
      router.push(`/competitive-intelligence/companies/${encodeURIComponent(companyId)}?tab=dossier&version=${result.version}`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The dossier could not be composed.");
    } finally {
      setPending(false);
    }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button variant={variant} disabled={pending} onClick={() => void compose()}>{pending ? "Composing…" : label}</Button>
      {error ? <span role="status" className="text-xs text-danger">{error}</span> : null}
    </span>
  );
}
