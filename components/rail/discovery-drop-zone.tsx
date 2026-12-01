"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { Pill } from "./primitives";

interface Report { name: string; outcome: string; message: string; confirmationLink?: { url: string; label: string | null }; state: string }
interface Row { name: string; status: "uploading" | "done" | "error"; report?: Report; error?: string }

const TONE: Record<string, "success" | "warning" | "neutral" | "danger"> = { saved: "success", needs_click: "warning", kept: "neutral", duplicate: "neutral", no_match: "warning", file_failed: "danger" };
const LABEL: Record<string, string> = { saved: "Saved", needs_click: "Click its link", kept: "Saved", duplicate: "Already added", no_match: "Saved, not matched", file_failed: "File not fetched" };

/**
 * For the person who signed up with their own email: drag the email in from the mail client (it arrives as an
 * .eml file), or upload the file they downloaded. Each file is read the way mail to the capture address is.
 */
export function DiscoveryDropZone({ workstreamId }: { workstreamId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);

  async function send(files: File[]) {
    for (const file of files) {
      setRows((current) => [{ name: file.name, status: "uploading" }, ...current]);
      const form = new FormData();
      form.set("file", file);
      try {
        const response = await fetch(`/api/v1/competitive-intelligence/discovery/workstreams/${encodeURIComponent(workstreamId)}/kit/drop`, { method: "POST", body: form });
        const data = await response.json().catch(() => ({})) as Report & { error?: string };
        if (!response.ok) throw new Error(data.error ?? "The file could not be added.");
        setRows((current) => current.map((row) => (row.name === file.name && row.status === "uploading" ? { name: file.name, status: "done", report: data } : row)));
      } catch (error) {
        setRows((current) => current.map((row) => (row.name === file.name && row.status === "uploading" ? { name: file.name, status: "error", error: error instanceof Error ? error.message : "The file could not be added." } : row)));
      }
    }
    router.refresh();
  }
  function onDrop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    const files = [...event.dataTransfer.files];
    if (files.length) void send(files);
  }

  return (
    <div className="grid gap-2">
      <div
        role="button" tabIndex={0} data-drop-zone
        aria-label="Drop the email or the downloaded file here, or press to choose a file"
        onClick={() => input.current?.click()}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); input.current?.click(); } }}
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`cursor-pointer rounded border border-dashed p-4 text-center text-sm ${over ? "border-brand bg-subtle" : "border-line"}`}
      >
        <p className="font-medium">Drop the email you received here</p>
        <p className="text-xs text-ink-muted">Drag it from your mail client (it arrives as an .eml file), or choose the PDF or deck you downloaded. Up to 8 MB each.</p>
        <input ref={input} type="file" multiple accept=".eml,.pdf,.pptx" className="sr-only" onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ""; if (files.length) void send(files); }} />
      </div>
      {rows.length ? (
        <ul className="grid gap-1 text-sm">
          {rows.map((row, index) => (
            <li key={`${row.name}-${index}`} className="rounded border border-line p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all">{row.name}</span>
                {row.status === "uploading" ? <Pill tone="neutral">Reading…</Pill> : row.status === "error" ? <Pill tone="danger">Not added</Pill> : <Pill tone={TONE[row.report!.outcome] ?? "neutral"}>{LABEL[row.report!.outcome] ?? "Added"}</Pill>}
              </div>
              <p className="text-xs text-ink-muted">{row.status === "error" ? row.error : row.report?.message}</p>
              {row.report?.confirmationLink ? <a href={row.report.confirmationLink.url} target="_blank" rel="noreferrer" className="break-all text-xs text-brand-ink underline">{row.report.confirmationLink.label ?? "Open the confirmation link"}</a> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
