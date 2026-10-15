"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./primitives";

// Marks a company as Self (your own company: the reference in matrices and the
// "Competitors only" scope). Only one company can be Self.
export function SelfToggle({ companyId, isSelf }: { companyId: string; isSelf: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function toggle() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}/self`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isSelf: !isSelf }),
      });
      if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? "Could not update Self.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update Self.");
    } finally {
      setPending(false);
    }
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button variant={isSelf ? "outlined" : "text"} disabled={pending} onClick={() => void toggle()} aria-pressed={isSelf}>
        {isSelf ? "You ✓" : "Mark as you"}
      </Button>
      {error ? <span role="status" className="text-xs text-danger">{error}</span> : null}
    </span>
  );
}
