"use client";

import { WorkingContextLink as Link } from "./working-context-link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { SCAN_CADENCES, SCAN_CADENCE_HINT, SCAN_CADENCE_LABEL, type ScanCadence } from "../../lib/regulator-schedule";
import { sendArchiveAction } from "./archive-controls";
import { Modal, SegmentedControl } from "./interactive";
import { CreateCompanyForm } from "../competitive-intelligence-actions";
import { Button } from "./primitives";
import { regulatorsHref } from "../../lib/regulators-view";

export type RegulatorSettingsData = {
  id: string;
  name: string;
  expectedUpdatedAt: string;
  shortCode: string;
  jurisdiction: string;
  websiteUrl: string;
  scanCadence: ScanCadence;
  /** Source types this regulator's sources actually use (read-only). */
  channels: string[];
  updateCount: number;
  /** Plain sentence about the last/next scheduled scan, built from stored data only. */
  scanStatus: string;
};

const field = "mt-1 w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm text-ink";

export function RegulatorSettingsButton({ data }: { data: RegulatorSettingsData }) {
  const router = useRouter();
  const scope = useSearchParams().get("scope") ?? undefined;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(data);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<RegulatorSettingsData>) => setDraft((current) => ({ ...current, ...patch }));

  function show() {
    setDraft(data);
    setConfirming(false);
    setError(null);
    setOpen(true);
  }

  async function save() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/regulators/${encodeURIComponent(data.id)}/settings`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: draft.name, websiteUrl: draft.websiteUrl, shortCode: draft.shortCode, jurisdiction: draft.jurisdiction,
          scanCadence: draft.scanCadence, expectedUpdatedAt: data.expectedUpdatedAt,
        }),
      });
      if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? "Could not save.");
      setOpen(false);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save.");
    } finally {
      setPending(false);
    }
  }

  async function archive() {
    setPending(true);
    const failure = await sendArchiveAction("company", data.id, "archive");
    setPending(false);
    if (failure) return setError(failure);
    setOpen(false);
    router.replace(regulatorsHref({ scope }));
    router.refresh();
  }

  return (
    <>
      <button type="button" aria-label={`Settings for ${data.name}`} onClick={show} className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-subtle hover:text-ink">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Regulator settings"
        footer={
          <>
            <Button variant="outlined" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={pending || !draft.name.trim()} onClick={() => void save()}>{pending ? "Saving…" : "Save"}</Button>
          </>
        }
      >
        <p className="mb-4 text-sm text-ink-muted">{data.name}</p>
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <label className="text-xs text-ink-muted">Name<input value={draft.name} onChange={(event) => set({ name: event.target.value })} className={field} /></label>
          <label className="text-xs text-ink-muted">Short code<input value={draft.shortCode} maxLength={8} onChange={(event) => set({ shortCode: event.target.value.toUpperCase() })} className={field} /></label>
          <label className="text-xs text-ink-muted">Jurisdiction<input value={draft.jurisdiction} onChange={(event) => set({ jurisdiction: event.target.value })} className={field} /></label>
          <span />
          <label className="col-span-2 text-xs text-ink-muted">Website<input value={draft.websiteUrl} onChange={(event) => set({ websiteUrl: event.target.value })} className={field} /></label>
        </div>
        <div className="mt-4">
          <p className="mb-1 text-xs text-ink-muted">Channels</p>
          {data.channels.length ? (
            <div className="flex flex-wrap gap-1.5">{data.channels.map((channel) => <span key={channel} className="rounded-full bg-brand-tint px-2.5 py-0.5 text-xs font-medium text-brand-ink">{channel}</span>)}</div>
          ) : <p className="text-xs text-ink-muted">No sources yet.</p>}
          <p className="mt-1 text-xs text-ink-muted">Taken from this regulator&apos;s sources. <Link prefetch={false} href={`/competitive-intelligence/companies/${data.id}`} className="text-brand-ink hover:underline">Manage sources</Link></p>
        </div>
        <div className="mt-4">
          <p className="mb-1 text-xs text-ink-muted">Background scan</p>
          <SegmentedControl label="Background scan cadence" value={draft.scanCadence} onChange={(id) => set({ scanCadence: id })} options={SCAN_CADENCES.map((id) => ({ id, label: SCAN_CADENCE_LABEL[id] }))} />
          <p className="mt-1 text-xs text-ink-muted">{SCAN_CADENCE_HINT[draft.scanCadence]}</p>
          <p className="mt-1 text-xs text-ink-muted">{data.scanStatus}</p>
        </div>
        {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
        <div className="mt-5 border-t border-line pt-4">
          {confirming ? (
            <div className="space-y-2 text-sm text-warning">
              <p>Archive {data.name}? Its {data.updateCount} {data.updateCount === 1 ? "update" : "updates"} will be hidden. You can restore it later.</p>
              <div className="flex gap-2">
                <Button disabled={pending} onClick={() => void archive()}>Archive regulator</Button>
                <Button variant="text" onClick={() => setConfirming(false)}>Cancel</Button>
              </div>
            </div>
          ) : <button type="button" onClick={() => setConfirming(true)} className="text-sm text-warning hover:underline">Archive regulator</button>}
        </div>
      </Modal>
    </>
  );
}

/** "Archived: <name> Restore" above the filters. Permanent deletion stays in the Archived regulators list below. */
export function ArchivedRegulatorsStrip({ items }: { items: { id: string; name: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!items.length) return null;
  async function restore(id: string) {
    setBusy(id);
    setError(await sendArchiveAction("company", id, "restore"));
    setBusy(null);
    router.refresh();
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
      Archived:
      {items.map((item) => (
        <span key={item.id} className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-2 py-0.5">
          {item.name}
          <button type="button" disabled={busy === item.id} onClick={() => void restore(item.id)} className="text-brand-ink hover:underline">Restore</button>
        </span>
      ))}
      {error ? <span role="alert" className="text-danger">{error}</span> : null}
    </div>
  );
}

/** Uploads go through Dataset Files, where the file is converted and matched to a regulator. */
export function UploadUpdateButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Upload update</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Upload update" footer={
        <>
          <Button variant="outlined" onClick={() => setOpen(false)}>Cancel</Button>
          <Link prefetch={false} href="/dataset?tab=files" className="inline-flex h-9 items-center rounded-full bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-hover">Open Dataset Files</Link>
        </>
      }>
        <p className="text-sm text-ink">Upload a PDF, PPT or image in Dataset Files. You confirm the regulator there, the file is processed, and it appears here as an update.</p>
        <p className="mt-2 text-sm text-ink-muted">Summary will appear once the file is processed.</p>
      </Modal>
    </>
  );
}

/** Same validated add flow as Dataset, opened in place with the regulator category preselected. */
export function AddRegulatorButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Add a regulator</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Add a regulator">
        {open ? <CreateCompanyForm defaultCategory="industry_governance" onCancel={() => setOpen(false)} /> : null}
      </Modal>
    </>
  );
}
