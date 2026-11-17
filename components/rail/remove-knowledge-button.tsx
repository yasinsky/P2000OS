"use client";

import { useApiAction } from "../competitive-intelligence-actions";

/** Removes an accepted fact from the company's knowledge (wrong company, outdated). The evidence stays. */
export function RemoveKnowledgeButton({ itemId }: { itemId: string }) {
  const { act, pending, message } = useApiAction();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="text-xs text-brand-ink hover:underline"
        onClick={() => {
          if (!window.confirm("Remove this fact from the company's knowledge? The stored evidence it came from is kept.")) return;
          void act(`/api/v1/competitive-intelligence/knowledge/${itemId}`, {}, { method: "DELETE", success: "Fact removed." });
        }}
      >{pending ? "Removing…" : "Remove"}</button>
      {message ? <span className="text-xs text-danger" role="status">{message}</span> : null}
    </span>
  );
}
