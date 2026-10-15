"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { SUGGESTED_LABELS, type DatasetFileRow, type FileDraft } from "../../lib/dataset-files";
import { Label, Modal, Select, Tabs } from "./interactive";
import { Button, Card, CompanyChip, Pill, type PillTone } from "./primitives";

type Company = { id: string; name: string; self?: boolean };
type Preview = { markdown: string; sourceHtml: string | null; originalUrl: string | null; metadata: Record<string, unknown> };
type PreviewTab = "Markdown" | "Source" | "Metadata";

const statusTone: Record<DatasetFileRow["status"], PillTone> = { Converted: "success", Processing: "warning", Failed: "danger" };
const typeOptions = [
  { value: "All", label: "All" },
  { value: "eml", label: "EML" },
  { value: "pdf", label: "PDF" },
  { value: "web", label: "Web" },
];

async function readError(response: Response, fallback: string) {
  try {
    return ((await response.json()) as { error?: string }).error ?? fallback;
  } catch {
    return fallback;
  }
}

function LabelAdder({ options, onAdd }: { options: string[]; onAdd: (label: string) => void }) {
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState("");
  if (custom) {
    return (
      <input
        autoFocus
        value={value}
        maxLength={40}
        aria-label="New label"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && value.trim()) { onAdd(value.trim()); setValue(""); setCustom(false); }
          if (event.key === "Escape") { setValue(""); setCustom(false); }
        }}
        onBlur={() => { setValue(""); setCustom(false); }}
        placeholder="Label, then Enter"
        className="w-28 rounded border border-line-strong bg-surface px-1.5 py-0.5 text-xs text-ink"
      />
    );
  }
  return (
    <select
      aria-label="Add label"
      value=""
      onChange={(event) => {
        if (event.target.value === "__custom") setCustom(true);
        else if (event.target.value) onAdd(event.target.value);
      }}
      className="rounded border border-dashed border-line-strong bg-transparent px-1.5 py-0.5 text-xs text-ink-muted"
    >
      <option value="">+ Label</option>
      {options.map((option) => <option key={option} value={option}>{option}</option>)}
      <option value="__custom">New label…</option>
    </select>
  );
}

function SourceFrame({ html }: { html: string }) {
  const [images, setImages] = useState(false);
  // Scripts never run (empty sandbox) and remote images stay blocked until asked for,
  // so opening a preview cannot tell the sender that the email was read.
  const doc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${images ? "https:" : "'none'"}; style-src 'unsafe-inline'"><base target="_blank"><style>body{font:14px/1.5 system-ui,sans-serif;margin:12px;color:#1f2937}img{max-width:100%;height:auto}</style>${html}`;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs text-ink-muted">
        <span>{images ? "Remote images loaded." : "Remote images are blocked."}</span>
        <Button variant="text" onClick={() => setImages(!images)}>{images ? "Block images" : "Load images"}</Button>
      </div>
      <iframe title="Original email" sandbox="" srcDoc={doc} className="h-96 w-full rounded border border-line bg-white" />
    </div>
  );
}

type Draft = FileDraft & { error?: string };

function ConfirmDialog({ drafts, companies, onConfirm, onSkip, onCancel }: {
  drafts: Draft[];
  companies: Company[];
  onConfirm: (draft: Draft) => Promise<string | null>;
  onSkip: () => void;
  onCancel: () => void;
}) {
  const [edits, setEdits] = useState<Partial<FileDraft>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = drafts[0];
  const d: Draft = { ...base, ...edits };
  const set = (patch: Partial<FileDraft>) => setEdits((current) => ({ ...current, ...patch }));
  const detected = d.confidence > 0.6;

  async function add() {
    setBusy(true);
    setError(null);
    const failure = await onConfirm(d);
    setBusy(false);
    if (failure) setError(failure);
    else setEdits({});
  }
  function leave(action: () => void) {
    setEdits({});
    setError(null);
    action();
  }

  return (
    <Modal
      open
      wide
      onClose={() => leave(onCancel)}
      title="Review before adding"
      footer={
        <>
          <Button variant="text" onClick={() => leave(onCancel)}>Cancel all</Button>
          <Button variant="outlined" onClick={() => leave(onSkip)}>Discard file</Button>
          <Button disabled={busy || !d.companyId || !d.markdown.trim()} onClick={() => void add()}>{busy ? "Adding…" : "Add to dataset"}</Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-ink-muted">
        Review the converted file and its metadata before adding it to the dataset.
        {drafts.length > 1 ? ` ${drafts.length} files in queue.` : ""}
      </p>
      <div className="grid gap-6 md:grid-cols-5">
        <div className="space-y-5 text-sm md:col-span-2">
          <label className="block">
            <span className="mb-1 block text-xs text-ink-muted">File name</span>
            <input value={d.name} maxLength={300} onChange={(event) => set({ name: event.target.value })} className="w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-ink" />
          </label>
          <div>
            <span className="mb-1 flex items-center justify-between text-xs text-ink-muted">
              Company
              <span className={detected ? "text-success" : "text-warning"}>
                {d.companyId ? (detected ? "Detected" : "Low confidence. Check before adding.") : "Choose a company."}
                {d.confidence ? ` · ${Math.round(d.confidence * 100)}%` : ""}
              </span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {companies.map((company) => (
                <button
                  key={company.id}
                  type="button"
                  aria-pressed={d.companyId === company.id}
                  onClick={() => set({ companyId: company.id, confidence: 1 })}
                  className={`rounded-full ${d.companyId === company.id ? "ring-2 ring-brand" : "opacity-60 hover:opacity-100"}`}
                >
                  <CompanyChip id={company.id} name={company.name} self={company.self} />
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="mb-1 block text-xs text-ink-muted">Labels (suggested)</span>
            <div className="flex flex-wrap items-center gap-1">
              {d.labels.map((label) => <Label key={label} onRemove={() => set({ labels: d.labels.filter((item) => item !== label) })}>{label}</Label>)}
              <LabelAdder options={SUGGESTED_LABELS.filter((label) => !d.labels.includes(label))} onAdd={(label) => set({ labels: [...d.labels, label] })} />
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-y-2 rounded-lg bg-subtle p-3">
            <dt className="text-ink-muted">Type</dt><dd className="font-mono uppercase">{d.type}</dd>
            <dt className="text-ink-muted">Date</dt>
            <dd><input type="date" value={d.date} onChange={(event) => set({ date: event.target.value })} className="rounded border border-line-strong bg-surface px-1 text-ink" /></dd>
            <dt className="text-ink-muted">Pages</dt><dd>{d.pages}</dd>
            {d.sender ? <><dt className="text-ink-muted">Sender</dt><dd className="truncate">{d.sender}</dd></> : null}
          </dl>
        </div>
        <label className="flex flex-col md:col-span-3">
          <span className="mb-1 text-xs text-ink-muted">Converted Markdown (editable)</span>
          <textarea value={d.markdown} onChange={(event) => set({ markdown: event.target.value })} className="min-h-80 flex-1 rounded-md border border-line-strong bg-surface p-3 font-mono text-xs leading-relaxed text-ink" />
        </label>
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
    </Modal>
  );
}

export function FilesWorkbench({ rows, companies, attentionOnly }: { rows: DatasetFileRow[]; companies: Company[]; attentionOnly: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [type, setType] = useState("All");
  const [attention, setAttention] = useState(attentionOnly);
  const [selected, setSelected] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [tab, setTab] = useState<PreviewTab>("Markdown");
  const [previews, setPreviews] = useState<Record<string, Preview | "loading" | "error">>({});
  const [labelOverrides, setLabelOverrides] = useState<Record<string, string[]>>({});
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [converting, setConverting] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState<{ done: number; total: number } | null>(null);
  const [importNote, setImportNote] = useState<string | null>(null);

  const labelsOf = (row: DatasetFileRow) => labelOverrides[row.id] ?? row.labels;
  const attentionCount = rows.filter((row) => row.needsAttention).length;
  const shown = rows.filter((row) => (type === "All" || row.type === type) && (!attention || row.needsAttention));
  const current = rows.find((row) => row.id === active) ?? null;
  const preview = active ? previews[active] : undefined;

  async function ingest(list: File[]) {
    if (!list.length) return;
    setErrors([]);
    setConverting((count) => count + list.length);
    const converted: Draft[] = [];
    const failures: string[] = [];
    await Promise.all(list.map(async (file) => {
      try {
        const body = new FormData();
        body.set("file", file);
        const response = await fetch("/api/v1/competitive-intelligence/files/convert", { method: "POST", body });
        if (!response.ok) failures.push(`${file.name}: ${await readError(response, "Could not convert.")}`);
        else converted.push(((await response.json()) as { draft: FileDraft }).draft);
      } catch {
        failures.push(`${file.name}: could not be uploaded.`);
      }
    }));
    setConverting((count) => count - list.length);
    setErrors(failures);
    setDrafts((queue) => [...queue, ...converted]);
  }

  // Re-reads every captured email through the same converter, one request per email.
  async function importCaptured() {
    setErrors([]);
    setImportNote(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/files/import", { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response, "Could not list captured emails."));
      const { emails } = (await response.json()) as { emails: { id: string; subject: string }[] };
      if (!emails.length) { setImportNote("No captured emails to import."); return; }
      let imported = 0;
      const needsCompany: string[] = [];
      const failed: string[] = [];
      setImporting({ done: 0, total: emails.length });
      for (const [index, email] of emails.entries()) {
        try {
          const result = await fetch("/api/v1/competitive-intelligence/files/import", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ emailId: email.id }),
          });
          if (!result.ok) failed.push(`${email.subject}: ${await readError(result, "Could not import.")}`);
          else if (((await result.json()) as { status: string }).status === "imported") imported += 1;
          else needsCompany.push(email.subject);
        } catch {
          failed.push(`${email.subject}: could not import.`);
        }
        setImporting({ done: index + 1, total: emails.length });
      }
      setImportNote(
        `Imported ${imported} of ${emails.length} captured emails.` +
        (needsCompany.length ? ` ${needsCompany.length} need a company; upload their .eml to choose one.` : ""),
      );
      setErrors(failed);
      router.refresh();
    } catch (error) {
      setErrors([error instanceof Error ? error.message : "Could not import captured emails."]);
    } finally {
      setImporting(null);
    }
  }

  async function confirm(draft: Draft): Promise<string | null> {
    try {
      const response = await fetch("/api/v1/competitive-intelligence/evidence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyId: draft.companyId,
          title: draft.title,
          content: draft.markdown,
          publishedAt: draft.date,
          labels: draft.labels,
          file: { name: draft.name, type: draft.type, pages: draft.pages, sender: draft.sender, sourceHtml: draft.sourceHtml },
        }),
      });
      if (!response.ok) return await readError(response, "Could not add the file.");
      const { evidenceId } = (await response.json()) as { evidenceId: string };
      setDrafts((queue) => queue.slice(1));
      void open(evidenceId);
      router.refresh();
      return null;
    } catch {
      return "Could not add the file.";
    }
  }

  async function open(id: string) {
    setActive(id);
    setTab("Markdown");
    if (previews[id] && previews[id] !== "error") return;
    setPreviews((all) => ({ ...all, [id]: "loading" }));
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/files/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error("preview failed");
      const loaded = (await response.json()) as Preview;
      setPreviews((all) => ({ ...all, [id]: loaded }));
    } catch {
      setPreviews((all) => ({ ...all, [id]: "error" }));
    }
  }

  async function saveLabels(id: string, labels: string[]) {
    const before = labelOverrides[id];
    setLabelOverrides((all) => ({ ...all, [id]: labels }));
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/files/${encodeURIComponent(id)}/labels`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ labels }),
      });
      if (!response.ok) throw new Error("save failed");
      router.refresh();
    } catch {
      setLabelOverrides((all) => {
        const next = { ...all };
        if (before) next[id] = before;
        else delete next[id];
        return next;
      });
      setErrors(["Labels could not be saved."]);
    }
  }

  function bulkAdd(label: string) {
    for (const row of rows) {
      const labels = labelsOf(row);
      if (selected.includes(row.id) && !labels.includes(label)) void saveLabels(row.id, [...labels, label]);
    }
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void ingest(Array.from(event.dataTransfer.files));
  }

  const allLabels = [...new Set([...SUGGESTED_LABELS, ...rows.flatMap(labelsOf)])];
  const companyOf = (id: string) => companies.find((company) => company.id === id);

  return (
    <div className="space-y-4">
      <Card
        title="Convert content into dataset"
        actions={<span className="hidden text-xs text-ink-muted sm:block">.eml, .pdf → Markdown, Source, Metadata</span>}
      >
        <div
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex flex-wrap items-center gap-4 rounded-lg border-2 border-dashed p-6 transition ${dragging ? "border-brand bg-brand-tint" : "border-line-strong bg-subtle"}`}
        >
          <input
            ref={input}
            type="file"
            multiple
            accept=".eml,.pdf"
            className="hidden"
            onChange={(event) => { void ingest(Array.from(event.target.files ?? [])); event.target.value = ""; }}
          />
          <div className="min-w-0 flex-1 basis-64">
            <p className="font-medium text-ink">
              {converting ? `Converting ${converting} file${converting > 1 ? "s" : ""} to Markdown…` : (
                <>Drop files here or <button type="button" onClick={() => input.current?.click()} className="text-brand-ink underline underline-offset-2">browse</button></>
              )}
            </p>
            <p className="text-sm text-ink-muted">Each file is converted, then you confirm the company and labels before it joins the dataset.</p>
            {importNote ? <p role="status" className="mt-1 text-sm text-ink">{importNote}</p> : null}
            {errors.map((message) => <p key={message} role="alert" className="mt-1 text-sm text-danger">{message}</p>)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outlined" disabled={importing !== null} onClick={() => void importCaptured()}>
              {importing ? `Importing ${importing.done}/${importing.total}…` : "Import captured emails"}
            </Button>
            <Button disabled={converting > 0} onClick={() => input.current?.click()}>Upload files</Button>
          </div>
        </div>
      </Card>

      {drafts.length > 0 ? (
        <ConfirmDialog
          key={`${drafts[0].name}-${drafts.length}`}
          drafts={drafts}
          companies={companies}
          onConfirm={confirm}
          onSkip={() => setDrafts((queue) => queue.slice(1))}
          onCancel={() => setDrafts([])}
        />
      ) : null}

      <div className="grid gap-4 lg:grid-cols-5">
        <Card
          className="lg:col-span-3"
          title={`Files (${shown.length})`}
          actions={
            <div className="flex items-end gap-3">
              <button
                type="button"
                aria-pressed={attention}
                disabled={!attentionCount && !attention}
                onClick={() => setAttention(!attention)}
                className={`mb-0.5 rounded-full px-3 py-1 text-xs font-medium ${attention ? "bg-warning-tint text-warning" : "bg-subtle text-ink-muted hover:text-ink disabled:opacity-50"}`}
              >
                Needs attention · {attentionCount}
              </button>
              <Select label="Type" value={type} onChange={setType} options={typeOptions} />
            </div>
          }
        >
          {selected.length > 0 ? (
            <div className="mb-3 flex items-center gap-3 rounded-lg bg-brand-tint px-3 py-2 text-sm">
              <span className="font-medium text-brand-ink">{selected.length} selected</span>
              <LabelAdder options={allLabels} onAdd={bulkAdd} />
              <Button variant="text" onClick={() => setSelected([])}>Clear</Button>
            </div>
          ) : null}
          {shown.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-ink-muted">
                  <tr><th className="w-6" /><th className="py-2">Name</th><th>Company</th><th>Status</th><th>Labels</th></tr>
                </thead>
                <tbody>
                  {shown.map((row) => {
                    const labels = labelsOf(row);
                    const company = companyOf(row.companyId);
                    return (
                      <tr key={row.id} onClick={() => void open(row.id)} className={`cursor-pointer border-t border-line ${active === row.id ? "bg-brand-tint/60" : "hover:bg-subtle"}`}>
                        <td onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.name}`}
                            checked={selected.includes(row.id)}
                            onChange={() => setSelected(selected.includes(row.id) ? selected.filter((id) => id !== row.id) : [...selected, row.id])}
                          />
                        </td>
                        <td className="max-w-64 py-2">
                          <span className="mr-2 rounded bg-subtle px-1 font-mono text-[10px] uppercase">{row.type}</span>
                          <span className="align-middle">{row.name}</span>
                        </td>
                        <td><CompanyChip id={row.companyId} name={row.companyName} self={company?.self} /></td>
                        <td><Pill tone={statusTone[row.status]}>{row.status}</Pill></td>
                        <td onClick={(event) => event.stopPropagation()}>
                          <div className="flex flex-wrap items-center gap-1">
                            {labels.map((label) => <Label key={label} onRemove={() => void saveLabels(row.id, labels.filter((item) => item !== label))}>{label}</Label>)}
                            <LabelAdder options={allLabels.filter((label) => !labels.includes(label))} onAdd={(label) => void saveLabels(row.id, [...labels, label])} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-ink-muted">
              {rows.length ? "No files match these filters." : "No files yet. Drop an .eml or .pdf above to start the dataset."}
              {rows.length && (attention || type !== "All") ? (
                <> <button type="button" onClick={() => { setAttention(false); setType("All"); }} className="text-brand-ink hover:underline">Clear filters</button></>
              ) : null}
            </p>
          )}
        </Card>

        <Card className="lg:col-span-2" title={current?.name ?? "Preview"}>
          {current ? (
            <div className="space-y-3">
              <Tabs label="Preview" tabs={(["Markdown", "Source", "Metadata"] as const).map((id) => ({ id, label: id }))} value={tab} onChange={setTab} />
              {preview === "loading" || !preview ? <p className="text-sm text-ink-muted">Loading…</p> : null}
              {preview === "error" ? <p role="alert" className="text-sm text-danger">The preview could not be loaded.</p> : null}
              {preview && typeof preview === "object" ? (
                <>
                  {tab === "Markdown" ? <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-ink">{preview.markdown}</pre> : null}
                  {tab === "Source" ? (
                    preview.sourceHtml ? <SourceFrame html={preview.sourceHtml} /> : (
                      <p className="text-sm text-ink-muted">
                        {preview.originalUrl
                          ? <>Captured from <a href={preview.originalUrl} target="_blank" rel="noreferrer" className="text-brand-ink hover:underline">the original page</a>.</>
                          : "The original file is not stored; the Markdown is the preserved text."}
                      </p>
                    )
                  ) : null}
                  {tab === "Metadata" ? (
                    <dl className="grid grid-cols-2 gap-y-2 text-sm">
                      {([
                        ["Company", current.companyName],
                        ["Type", String(preview.metadata.type ?? current.type).toUpperCase()],
                        ["Date", String(preview.metadata.date ?? "")],
                        ["Pages", String(preview.metadata.pages ?? 1)],
                        ["Sender", preview.metadata.sender ? String(preview.metadata.sender) : "—"],
                        ["Status", current.status],
                        ["Labels", labelsOf(current).join(", ") || "—"],
                        ["Detected themes", Array.isArray(preview.metadata.categories) && preview.metadata.categories.length ? (preview.metadata.categories as string[]).join(", ") : "—"],
                      ] as [string, string][]).map(([key, value]) => (
                        <div key={key} className="contents"><dt className="text-ink-muted">{key}</dt><dd>{value}</dd></div>
                      ))}
                    </dl>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-ink-muted">Select a file to preview it.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
