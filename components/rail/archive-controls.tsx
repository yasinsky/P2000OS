"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ARCHIVE_ENTITY_LABEL, type ArchiveAction, type ArchiveEntity, type ArchivedItem } from "../../lib/competitive-intelligence/archive";
import { formatCiDate } from "../competitive-intelligence-ui";
import { Modal } from "./interactive";
import { Button, Card } from "./primitives";

// The one archive pattern: Dismiss archives, the Archive view restores or deletes
// permanently (after confirmation). Archived items never reach analysis.

export async function sendArchiveAction(entity: ArchiveEntity, id: string, action: ArchiveAction, text?: string): Promise<string | null> {
  try {
    const response = await fetch("/api/v1/competitive-intelligence/archive", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entity, id, action, text }),
    });
    if (response.ok) return null;
    return ((await response.json()) as { error?: string }).error ?? "Could not update the archive.";
  } catch {
    return "Could not update the archive.";
  }
}

/** "Dismiss" = archive. Restorable from the Archive view. */
export function DismissButton({ entity, id, text, label = "Dismiss", variant = "text" }: {
  entity: ArchiveEntity;
  id: string;
  /** Kept with the archived item when the entity has no stored title (statements). */
  text?: string;
  label?: string;
  variant?: "text" | "outlined";
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function dismiss() {
    setPending(true);
    setError(await sendArchiveAction(entity, id, "archive", text));
    setPending(false);
    router.refresh();
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button variant={variant} disabled={pending} onClick={() => void dismiss()} title={`Archive this ${ARCHIVE_ENTITY_LABEL[entity]}; it stops counting in analysis and can be restored.`}>
        {pending ? "Dismissing…" : label}
      </Button>
      {error ? <span role="status" className="text-xs text-danger">{error}</span> : null}
    </span>
  );
}

/** Archive view for one entity: restore, or delete permanently with confirmation. */
export function ArchiveSection({ entity, items, title }: { entity: ArchiveEntity; items: ArchivedItem[]; title?: string }) {
  const router = useRouter();
  const label = ARCHIVE_ENTITY_LABEL[entity];
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<ArchivedItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(item: ArchivedItem, action: ArchiveAction) {
    setBusy(item.id);
    setError(null);
    const failure = await sendArchiveAction(entity, item.id, action);
    setBusy(null);
    if (failure) setError(failure);
    else {
      setConfirming(null);
      router.refresh();
    }
  }

  if (!items.length) return null;
  return (
    <Card title={`${title ?? "Archive"} · ${items.length}`}>
      <p className="mb-3 text-sm text-ink-muted">
        Archived {label === "company" ? "companies" : `${label}s`} are left out of analysis, statements, search, the dossier and briefs. Restore one to bring it back, or delete it permanently.
      </p>
      <ul className="divide-y divide-line">
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{item.title}</p>
              <p className="text-xs text-ink-muted">
                {[item.companyName, item.archivedAt ? `Archived ${formatCiDate(item.archivedAt)}` : null].filter(Boolean).join(" · ")}
              </p>
            </div>
            <Button variant="outlined" disabled={busy === item.id} onClick={() => void run(item, "restore")}>Restore</Button>
            <Button variant="text" disabled={busy === item.id} onClick={() => { setError(null); setConfirming(item); }}>Delete permanently…</Button>
          </li>
        ))}
      </ul>
      {error && !confirming ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
      <Modal
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        title={`Delete this ${label} permanently?`}
        footer={
          <>
            <Button variant="outlined" onClick={() => setConfirming(null)}>Keep in archive</Button>
            <Button disabled={busy !== null} onClick={() => confirming && void run(confirming, "delete")}>{busy ? "Deleting…" : "Delete permanently"}</Button>
          </>
        }
      >
        <p className="text-sm text-ink">{confirming?.title}</p>
        <p className="mt-2 text-sm text-ink-muted">
          {entity === "company" ? "Its sources, evidence, insights and briefs are deleted with it. " : entity === "evidence" ? "Its analyses and the insights derived from it are deleted with it. " : ""}
          This cannot be undone.
        </p>
        {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
      </Modal>
    </Card>
  );
}
