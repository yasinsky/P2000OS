"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CI_IMPACTS, CI_REVIEW_STATUSES, type CiImpact, type CiReviewStatus } from "../../lib/competitive-intelligence/types";
import { Select } from "./interactive";

// A person's own triage of a regulatory update. Saved on change; no AI is involved.
export function UpdateReviewControls({ evidenceId, status, impact }: { evidenceId: string; status: CiReviewStatus; impact: CiImpact | null }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save(change: { status?: string; impact?: string | null }) {
    setPending(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/evidence/${encodeURIComponent(evidenceId)}/review-state`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      });
      if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? "Could not save.");
      setMessage("Saved.");
      router.refresh();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Could not save.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-3" aria-busy={pending}>
      <Select label="Status" value={status} onChange={(value) => void save({ status: value })} options={CI_REVIEW_STATUSES.map(([value, label]) => ({ value, label }))} />
      <Select label="Impact" value={impact ?? ""} onChange={(value) => void save({ impact: value || null })} options={[{ value: "", label: "Not set" }, ...CI_IMPACTS.map(([value, label]) => ({ value, label }))]} />
      {message ? <span role="status" className="pb-2 text-xs text-ink-muted">{message}</span> : null}
    </div>
  );
}
