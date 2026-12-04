"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { SUGGESTED_LABELS, findDuplicate, contentKey, type DatasetFileRow, type FileDraft } from "../../lib/dataset-files";
import type { ImportableEmail, ImportResult } from "../../lib/dataset-files-import";
import { Label, Modal, Select, Tabs } from "./interactive";
import { ReviewCompare, type CompareStatus } from "./file-review-compare";
import { Button, Card, CompanyChip, Pill, type PillTone } from "./primitives";
import { StatusMessage, useApiAction } from "../competitive-intelligence-actions";
import { stalledWorkHint } from "../../lib/problem-hints";
import { WorkingContextLink } from "./working-context-link";
import { LinkedDocumentsPanel } from "./linked-documents-panel";
import { setUrlParam } from "../../lib/url-state";

type Company = { id: string; name: string; self?: boolean };
type FileAsset = { size: number; contentType: string; name: string };
type Preview = { markdown: string; sourceHtml: string | null; originalUrl: string | null; asset: FileAsset | null; metadata: Record<string, unknown> };
type PreviewTab = "Markdown" | "Source" | "Metadata";

const statusTone: Record<DatasetFileRow["status"], PillTone> = {
  "Source stored": "neutral", "Text ready": "success", "Looks like an error page": "warning", "Has proposals": "warning",
  Unresolved: "warning", Processing: "info", Failed: "danger",
};
/** Offered on files whose AI analysis did not finish: retry in place, with the likely cause and where to fix it. */
function RetryAnalysis({ id, primary }: { id: string; primary?: boolean }) {
  const { act, pending, message, tone, fix } = useApiAction();
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant={primary ? "filled" : "outlined"}
        disabled={pending}
        onClick={() => void act(`/api/v1/competitive-intelligence/evidence/${encodeURIComponent(id)}/process`, {}, { success: "Analysis finished. The file is now part of the knowledge base." })}
        className="whitespace-nowrap"
      >{pending ? "Analyzing…" : "Retry analysis"}</Button>
      {pending ? <span className="text-xs text-ink-muted" role="status">This can take up to a minute.</span> : null}
      <StatusMessage message={message} tone={tone} fix={fix} />
    </div>
  );
}

function StalledHint({ kind }: { kind: "analysis" }) {
  const hint = stalledWorkHint(kind);
  return (
    <p className="mt-0.5 text-xs text-warning">
      {hint.message}{hint.fix ? <>{" "}<WorkingContextLink prefetch={false} href={hint.fix.href} className="underline">{hint.fix.label} →</WorkingContextLink></> : null}
    </p>
  );
}

const typeOptions = [
  { value: "All", label: "All" },
  { value: "eml", label: "EML" },
  { value: "pdf", label: "PDF" },
  { value: "pptx", label: "PPTX" },
  { value: "md", label: "MD" },
  { value: "web", label: "Web" },
];

const fileKinds: Record<string, { label: string; tone: string }> = {
  pdf: { label: "PDF", tone: "bg-danger-tint text-danger" },
  pptx: { label: "PPTX", tone: "bg-warning-tint text-warning" },
  md: { label: "MD", tone: "bg-brand/10 text-brand-ink" },
  eml: { label: "EML", tone: "bg-brand/10 text-brand-ink" },
  web: { label: "WEB", tone: "bg-subtle text-ink-muted" },
};

function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// File-type visual for the preview header: a document glyph with the type on it, the full name
// (clamped, never overflowing the card) and, when the original is stored, Open and Download.
function FileTile({ id, name, type, pages, asset }: { id: string; name: string; type: string; pages: number; asset: FileAsset | null }) {
  const kind = fileKinds[type] ?? fileKinds.web;
  const href = `/api/v1/competitive-intelligence/files/${id}/original`;
  return (
    <div className="flex items-start gap-3 rounded-lg border border-line p-3">
      <span aria-hidden="true" className={`relative flex h-14 w-11 shrink-0 flex-col items-center justify-end rounded-md pb-1.5 font-mono text-[10px] font-medium ${kind.tone}`}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="mb-0.5">
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" />
        </svg>
        {kind.label}
      </span>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]" title={name}>{name}</p>
        <p className="mt-0.5 text-xs text-ink-muted">
          {kind.label}{asset ? ` · ${formatBytes(asset.size)}` : ""}{type === "pdf" || type === "pptx" ? ` · ${pages} ${pages === 1 ? "page" : "pages"}` : ""}
        </p>
        {asset ? (
          <div className="mt-2 flex flex-wrap gap-2">
            <a href={href} target="_blank" rel="noreferrer" className="rounded-full border border-line px-3 py-1 text-sm hover:bg-subtle">Open in new tab</a>
            <a href={`${href}?download=1`} className="rounded-full border border-line px-3 py-1 text-sm hover:bg-subtle">Download</a>
          </div>
        ) : type === "pdf" || type === "pptx" || type === "eml" ? (
          <p className="mt-2 text-xs text-ink-muted">{type === "eml"
            ? "No raw email file is stored with this dataset record. Captured raw emails remain in your account-private inbox; Markdown is the preserved dataset text."
            : "No original binary file is stored with this dataset record. Markdown is the preserved text."}</p>
        ) : null}
      </div>
    </div>
  );
}

async function readError(response: Response, fallback: string) {
  try {
    return ((await response.json()) as { error?: string }).error ?? fallback;
  } catch {
    return fallback;
  }
}

async function readCapturedInventory(): Promise<ImportableEmail[]> {
  const response = await fetch("/api/v1/competitive-intelligence/files/import", { cache: "no-store" });
  if (!response.ok) throw new Error(await readError(response, "Could not load captured emails."));
  const result = await response.json() as { emails: ImportableEmail[] };
  if (!Array.isArray(result.emails)) throw new Error("The capture inventory response was invalid. Retry loading received emails.");
  return result.emails;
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
      className="min-w-0 max-w-full rounded border border-dashed border-line-strong bg-transparent px-1.5 py-0.5 text-xs text-ink-muted"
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
      <p className="text-xs text-ink-muted">Sanitized email HTML preview, not the raw MIME message.</p>
      <div className="flex items-center justify-between text-xs text-ink-muted">
        <span>{images ? "Remote images loaded." : "Remote images are blocked."}</span>
        <Button variant="text" onClick={() => setImages(!images)}>{images ? "Block images" : "Load images"}</Button>
      </div>
      <iframe title="Sanitized email preview" sandbox="" srcDoc={doc} className="h-96 w-full rounded border border-line bg-white" />
    </div>
  );
}

type Draft = FileDraft & { error?: string };

function QueueProgress({ index, total }: { index: number; total: number }) {
  return (
    <div className="mb-4" role="status" aria-label={`File ${index} of ${total}`}>
      <div className="mb-1 flex items-center justify-between text-xs text-ink-muted">
        <span className="font-medium text-ink">{index} of {total}</span>
        <span>{Math.max(total - index, 0)} left in the queue</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
        <div className="h-full rounded-full bg-brand" style={{ width: `${Math.round(((index - 1) / Math.max(total, 1)) * 100)}%` }} />
      </div>
    </div>
  );
}

function ConfirmDialog({ drafts, companies, progress, onConfirm, onDismiss, onCancel }: {
  drafts: Draft[];
  companies: Company[];
  progress: { index: number; total: number };
  onConfirm: (draft: Draft, decisions: CompareStatus["decisions"]) => Promise<string | null>;
  onDismiss: (draft: Draft) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [edits, setEdits] = useState<Partial<FileDraft>>({});
  const [pane, setPane] = useState<"Markdown" | "Source">("Markdown");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [proposedTitle, setProposedTitle] = useState<string | null>(null);
  const [compare, setCompare] = useState<CompareStatus>({ pending: false, unresolved: 0, decisions: { resolutions: {}, kinds: {} } });
  const base = drafts[0];
  const d: Draft = { ...base, ...edits };
  const set = (patch: Partial<FileDraft>) => setEdits((current) => ({ ...current, ...patch }));
  const detected = d.confidence > 0.6;

  async function suggestTitle() {
    setSuggesting(true);
    setProposedTitle(null);
    setError(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/files/titles", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: [{ key: "draft", markdown: d.markdown }] }),
      });
      if (!response.ok) throw new Error(await readError(response, "Title suggestion failed."));
      const result = await response.json() as { titles?: { draft?: string }; source?: string };
      if (result.source !== "ai" || !result.titles?.draft) throw new Error("No AI suggestion was returned. Your title is unchanged.");
      setProposedTitle(result.titles.draft);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Title suggestion failed. Your file is unchanged.");
    } finally {
      setSuggesting(false);
    }
  }

  async function add() {
    setBusy(true);
    setError(null);
    const failure = await onConfirm(d, compare.decisions);
    setBusy(false);
    if (failure) setError(failure);
    else setEdits({});
  }
  function leave(action: () => void) {
    setEdits({});
    setError(null);
    setLeaving(false);
    action();
  }
  async function dismiss() {
    setBusy(true);
    setError(null);
    const failure = await onDismiss(d);
    setBusy(false);
    if (failure) setError(failure);
    else setEdits({});
  }

  return (
    <Modal
      open
      wide
      onClose={() => leave(onCancel)}
      onRequestClose={() => setLeaving(true)}
      title="Review before adding"
      footer={
        leaving ? (
          <>
            <p role="alertdialog" aria-label="Discard this review?" className="mr-auto self-center text-sm text-ink">
              Discard this review? Changes to this file{progress.total - progress.index > 0 ? ` and the ${progress.total - progress.index} left in the queue` : ""} are lost.
            </p>
            <Button variant="outlined" autoFocus onClick={() => setLeaving(false)}>Keep editing</Button>
            <Button onClick={() => leave(onCancel)}>Discard and close</Button>
          </>
        ) : (
          <>
            <Button variant="text" onClick={() => setLeaving(true)}>Cancel all</Button>
            <Button variant="outlined" disabled={busy} onClick={() => void dismiss()}>Dismiss</Button>
            <Button disabled={busy || suggesting || !d.companyId || !d.title.trim() || !d.markdown.trim() || compare.pending || compare.unresolved > 0 || Boolean(d.emailId && !share)} onClick={() => void add()}>{busy ? "Adding…" : "Add to dataset"}</Button>
          </>
        )
      }
    >
      <QueueProgress index={progress.index} total={progress.total} />
      <p className="mb-4 text-sm text-ink-muted">Manual review and Add to dataset use deterministic processing, not AI. Check the title, text, company, metadata and labels, and resolve any conflict with existing knowledge; nothing is stored until you add it, and preparation does not create insights or accepted events.</p>
      {d.release ? <p role="note" className="mb-4 rounded-lg bg-brand-tint px-3 py-2 text-sm text-brand-ink">Release-notes entry {d.release.entryId} · {d.release.status === "new_version" ? "a changed entry: it will be added as a new version of the stored one" : "new entry"}. It is stored as release-notes evidence, as before.</p> : null}
      {d.textReady === false ? <p role="status" className="mb-4 text-sm text-warning">No extractable body text was found. Add usable text manually below, or store this as a source-only file needing attention. No OCR or AI reading has run.</p> : null}
      {d.emailId ? <label className="mb-4 flex items-start gap-2 rounded-lg bg-warning-tint p-3 text-sm text-ink">
        <input type="checkbox" checked={share} onChange={(event) => setShare(event.target.checked)} />
        <span>I confirm copying this email&apos;s reviewed text and metadata from my private capture inbox into the app dataset, visible to people with access to this app. It can then appear in evidence, search, statements and explicitly requested AI tasks. The raw captured email stays account-private.</span>
      </label> : null}
      {d.duplicate ? (
        <p role="note" className="mb-4 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">
          Looks like a {d.duplicate.kind === "exact" ? "copy" : "near-duplicate"} of “{d.duplicate.title}”, which is already in the dataset. Dismiss it, or add it anyway after checking.
        </p>
      ) : null}
      <div className="grid gap-6 md:grid-cols-5">
        <div className="space-y-5 text-sm md:col-span-2">
          <label className="block">
            <span className="mb-1 block text-xs text-ink-muted">Document title</span>
            <input value={d.title} maxLength={300} onChange={(event) => set({ title: event.target.value })} className="w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-ink" />
          </label>
          <p className="break-words text-xs text-ink-muted">Original filename (unchanged): {d.name}</p>
          <div className="space-y-2">
            <Button variant="outlined" onClick={() => setAiOpen(!aiOpen)}>AI title assistance (optional)</Button>
            {aiOpen ? <div className="space-y-2 rounded-lg bg-subtle p-3">
              <p className="text-xs text-ink-muted">Suggest a four-word title for this file. Sends only the first 1,200 characters of the current Markdown to the configured AI provider as confidential input. Economy routing; maximum task cost $0.01. No web search. Nothing is applied until you accept it; manual review remains available.</p>
              <Button disabled={suggesting || !d.markdown.trim() || d.textReady === false} onClick={() => void suggestTitle()}>{suggesting ? "Suggesting…" : "Suggest title with AI"}</Button>
              {proposedTitle ? <div role="status" className="space-y-2 text-sm">
                <p>Current: {d.title}</p><p>Proposed: {proposedTitle}</p>
                <Button variant="outlined" onClick={() => { set({ title: proposedTitle }); setProposedTitle(null); }}>Apply title</Button>
                <Button variant="text" onClick={() => setProposedTitle(null)}>Reject suggestion</Button>
              </div> : null}
            </div> : null}
          </div>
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
          <div className="grid gap-2">
            {([["documentType", "Document type", "e.g. release, pricing, press"], ["product", "Product", "Product or area, if any"], ["sourceUrl", "Source URL", "https://…"]] as const).map(([name, label, placeholder]) => (
              <label key={name} className="block">
                <span className="mb-1 block text-xs text-ink-muted">{label}</span>
                <input
                  value={(d.fields ?? { documentType: "", product: "", sourceUrl: "" })[name]}
                  placeholder={placeholder}
                  maxLength={name === "sourceUrl" ? 2000 : 120}
                  type={name === "sourceUrl" ? "url" : "text"}
                  onChange={(event) => set({ fields: { documentType: "", product: "", sourceUrl: "", ...d.fields, [name]: event.target.value } })}
                  className="w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-ink"
                />
              </label>
            ))}
          </div>
          <dl className="grid grid-cols-2 gap-y-2 rounded-lg bg-subtle p-3">
            <dt className="text-ink-muted">Type</dt><dd className="font-mono uppercase">{d.type}</dd>
            <dt className="text-ink-muted">Date</dt>
            <dd><input type="date" value={d.date} onChange={(event) => set({ date: event.target.value })} className="rounded border border-line-strong bg-surface px-1 text-ink" /></dd>
            {d.release ? <><dt className="text-ink-muted">Last edited</dt>
              <dd><input type="date" aria-label="Last edited" value={d.release.lastEdited.slice(0, 10)} onChange={(event) => set({ release: { ...d.release!, lastEdited: event.target.value } })} className="rounded border border-line-strong bg-surface px-1 text-ink" /></dd></> : null}
            <dt className="text-ink-muted">Pages</dt><dd>{d.pages}</dd>
            {d.sender ? <><dt className="text-ink-muted">Sender</dt><dd className="truncate">{d.sender}</dd></> : null}
          </dl>
        </div>
        <div className="flex flex-col gap-2 md:col-span-3">
          <Tabs label="Evidence preview" tabs={[{ id: "Markdown" as const, label: "Markdown (editable)" }, { id: "Source" as const, label: "Source" }]} value={pane} onChange={setPane} />
          {pane === "Markdown" ? (
            <textarea aria-label="Converted Markdown" value={d.markdown} onChange={(event) => set({ markdown: event.target.value, textReady: Boolean(event.target.value.trim()) })} className="min-h-80 flex-1 rounded-md border border-line-strong bg-surface p-3 font-mono text-xs leading-relaxed text-ink" />
          ) : d.sourceHtml ? <SourceFrame html={d.sourceHtml} /> : (
            <p className="text-sm text-ink-muted">{d.asset
              ? "The original binary file is retained. Open or download it from the file preview after adding. The editable Markdown is extracted text, not the original."
              : "No retained original asset is available in Dataset. The converted Markdown will be preserved when you add it; captured raw emails remain in your private inbox."}</p>
          )}
        </div>
      </div>
      <ReviewCompare
        key={d.companyId ?? "none"}
        companyId={d.companyId}
        companyName={companies.find((company) => company.id === d.companyId)?.name ?? null}
        markdown={d.markdown}
        onStatus={setCompare}
      />
      {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
    </Modal>
  );
}

type Decision = "review" | "dismiss";

function draftKey(draft: Draft, index: number) {
  return draft.emailId ?? `${draft.name}-${index}`;
}

/** Step one of manual review: each queued item is either reviewed by hand or dismissed. Duplicates start on Dismiss. */
function TriageDialog({ drafts, onContinue, onCancel }: {
  drafts: Draft[];
  onContinue: (decisions: Record<string, Decision>) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>(
    () => Object.fromEntries(drafts.map((draft, index) => [draftKey(draft, index), draft.duplicate ? "dismiss" : "review"])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toReview = Object.values(decisions).filter((value) => value === "review").length;
  const duplicates = drafts.filter((draft) => draft.duplicate).length;
  const set = (key: string, value: Decision) => setDecisions((current) => ({ ...current, [key]: value }));

  async function proceed() {
    setBusy(true);
    setError(null);
    const failure = await onContinue(decisions);
    setBusy(false);
    if (failure) setError(failure);
  }

  return (
    <Modal
      open
      wide
      onClose={onCancel}
      title="Needs your review"
      footer={
        <>
          <Button variant="text" disabled={busy} onClick={onCancel}>Decide later</Button>
          <Button disabled={busy} onClick={() => void proceed()}>
            {busy ? "Preparing…" : toReview ? `Review ${toReview} manually` : "Dismiss selected"}
          </Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-ink-muted">
        {drafts.length} captured email{drafts.length === 1 ? "" : "s"} ready for manual review. Nothing has been copied into the app dataset yet.
        {duplicates ? ` ${duplicates} look${duplicates === 1 ? "s" : ""} like files already in the dataset, so Dismiss is suggested.` : ""}
        {" "}Dismissed items stay out of the dataset and every analysis.
      </p>
      <ul className="divide-y divide-line">
        {drafts.map((draft, index) => {
          const key = draftKey(draft, index);
          const decision = decisions[key];
          return (
            <li key={key} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{draft.title || draft.name}</p>
                <p className="truncate text-xs text-ink-muted">
                  {draft.sender ?? "Sender not identified"} · {draft.date}
                  {draft.duplicate ? ` · matches “${draft.duplicate.title}”` : draft.companyId ? " · company suggested; confirm before adding" : " · no company identified"}
                </p>
              </div>
              <Pill tone={draft.duplicate ? "warning" : "info"}>{draft.duplicate ? "Possible duplicate" : draft.companyId ? "Needs confirmation" : "Needs company"}</Pill>
              <div className="inline-flex rounded-full bg-subtle p-1" role="group" aria-label={`Decision for ${draft.title || draft.name}`}>
                {([["review", "Review manually"], ["dismiss", "Dismiss"]] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={decision === value}
                    onClick={() => set(key, value)}
                    className={`rounded-full px-3 py-1 text-xs ${decision === value ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
    </Modal>
  );
}

function FormatChip({ emoji, tone = "brand", children }: { emoji: string; tone?: "brand" | "muted"; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${tone === "brand" ? "bg-brand-tint text-brand-ink" : "bg-subtle text-ink-muted"}`}>
      <span aria-hidden="true">{emoji}</span>
      {children}
    </span>
  );
}

export function FilesWorkbench({ rows, archivedRows = [], companies, attentionOnly, emailCapture = true, initialFile = null, initialType = "All", initialPreview = null, pagination = null, rangeLabel = null, archivePagination = null }: { pagination?: ReactNode; rangeLabel?: string | null; archivePagination?: ReactNode; rows: DatasetFileRow[]; archivedRows?: DatasetFileRow[]; companies: Company[]; attentionOnly: boolean; emailCapture?: boolean; initialFile?: string | null; initialType?: string; initialPreview?: PreviewTab | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const input = useRef<HTMLInputElement>(null);
  const previewId = useId();
  const previewRegion = useRef<HTMLDivElement>(null);
  const filesRegion = useRef<HTMLDivElement>(null);
  const previewTrigger = useRef<HTMLButtonElement | null>(null);
  const focusPreview = useRef(false);
  const [type, setType] = useState(typeOptions.some((option) => option.value === initialType) ? initialType : "All");
  const attention = attentionOnly;
  const [selected, setSelected] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(initialFile && rows.some((row) => row.id === initialFile) ? initialFile : null);
  // null = the default: Source when the original is stored (or linked), otherwise the Markdown.
  const [chosenTab, setTab] = useState<PreviewTab | null>(initialPreview);
  const [previews, setPreviews] = useState<Record<string, Preview | "loading" | "error">>({});
  const [labelOverrides, setLabelOverrides] = useState<Record<string, string[]>>({});
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [converting, setConverting] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  // Spoken outcome of a bulk action; the bar that held focus is gone afterwards.
  const [bulkNote, setBulkNote] = useState("");
  const [notedCount, setNotedCount] = useState(0);
  if (notedCount !== selected.length) { setNotedCount(selected.length); if (selected.length > 0) setBulkNote(""); }
  const [skipped, setSkipped] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState<{ done: number; total: number } | null>(null);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [inventory, setInventory] = useState<ImportableEmail[] | null>(null);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const [triage, setTriage] = useState<Draft[] | null>(null);
  const [handled, setHandled] = useState(0);
  const [showArchive, setShowArchive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<DatasetFileRow | null>(null);

  async function refreshInventory() {
    try {
      setInventory(await readCapturedInventory());
      setInventoryError(null);
    } catch (caught) {
      setInventoryError(caught instanceof Error ? caught.message : "Could not load captured emails.");
    }
  }
  useEffect(() => {
    let active = true;
    void readCapturedInventory().then(
      (emails) => { if (active) setInventory(emails); },
      (caught: unknown) => { if (active) setInventoryError(caught instanceof Error ? caught.message : "Could not load captured emails."); },
    );
    return () => { active = false; };
  }, []);

  // A returned-to or shared link names the file to preview; load it once.
  useEffect(() => { if (active) void open(active); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const labelsOf = (row: DatasetFileRow) => labelOverrides[row.id] ?? row.labels;
  const attentionCount = rows.filter((row) => row.needsAttention).length;
  const shown = rows.filter((row) => (type === "All" || row.type === type) && (!attention || row.needsAttention));
  const current = rows.find((row) => row.id === active) ?? null;
  const preview = active ? previews[active] : undefined;
  const hasSource = typeof preview === "object" && Boolean(preview.sourceHtml || preview.originalUrl || preview.asset);
  const tab: PreviewTab = chosenTab ?? (hasSource ? "Source" : "Markdown");
  const returnParams = new URLSearchParams(params.toString());
  returnParams.set("tab", "files");
  if (active) returnParams.set("file", active);
  if (type !== "All") returnParams.set("fileType", type); else returnParams.delete("fileType");
  returnParams.set("preview", tab);
  const fileReturnHref = `${pathname}?${returnParams}${active ? `#file-${active}` : ""}`;

  useEffect(() => {
    if (focusPreview.current) {
      previewRegion.current?.focus();
      focusPreview.current = false;
    }
  }, [active]);

  // manifest.json is not a document: it tells release-notes entries which ones are new or changed.
  async function ingest(picked: File[]) {
    if (!picked.length) return;
    setErrors([]);
    setSkipped([]);
    const manifestFile = picked.find((file) => file.name.toLowerCase() === "manifest.json");
    const list = picked.filter((file) => file !== manifestFile);
    const failures: string[] = [];
    if (manifestFile && !list.some((file) => /\.(md|markdown)$/i.test(file.name))) failures.push("manifest.json: add the release-notes .md files it describes.");
    if (!list.length) { setErrors(failures); return; }
    setConverting((count) => count + list.length);
    const converted: Draft[] = [];
    const notes: string[] = [];
    const manifest = manifestFile ? await manifestFile.text() : null;
    await Promise.all(list.map(async (file) => {
      try {
        const body = new FormData();
        body.set("file", file);
        if (manifest !== null && /\.(md|markdown)$/i.test(file.name)) body.set("manifest", manifest);
        const response = await fetch("/api/v1/competitive-intelligence/files/convert", { method: "POST", body });
        if (!response.ok) failures.push(`${file.name}: ${await readError(response, "Could not convert.")}`);
        else {
          const result = (await response.json()) as { draft?: FileDraft; skipped?: { name: string; reason: string } };
          if (result.skipped) notes.push(`${result.skipped.name}: ${result.skipped.reason}`);
          else if (result.draft) converted.push(result.draft);
        }
      } catch {
        failures.push(`${file.name}: could not be uploaded.`);
      }
    }));
    setConverting((count) => count - list.length);
    setErrors(failures);
    setSkipped(notes);
    setDrafts((queue) => [...queue, ...converted]);
  }

  // Re-reads every captured email through the same converter, one request per email.
  async function importCaptured(emailId?: string) {
    setErrors([]);
    setImportNote(null);
    try {
      const allEmails = await readCapturedInventory();
      const emails = allEmails.filter((email) => email.status !== "dismissed" && (!emailId || email.id === emailId));
      if (!emails.length) { setImportNote("No captured emails to import."); return; }
      let alreadyPresent = 0;
      const reviews: Draft[] = [];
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
          else {
            const outcome = (await result.json()) as ImportResult;
            if (outcome.status === "already_present") alreadyPresent += 1;
            else if (outcome.status === "review") {
              // Duplicates inside the batch are flagged against earlier queued drafts too.
              const earlier = reviews.map((item) => ({ id: item.emailId ?? item.name, title: item.title, companyId: item.companyId, sender: item.sender, date: item.date, key: contentKey(item.markdown) }));
              const inBatch = outcome.draft.duplicate ? null : findDuplicate({ title: outcome.draft.title, companyId: outcome.draft.companyId, sender: outcome.draft.sender, date: outcome.draft.date, key: contentKey(outcome.draft.markdown) }, earlier);
              reviews.push({ ...outcome.draft, duplicate: outcome.draft.duplicate ?? inBatch });
            } else failed.push(`${email.subject}: the server returned an unknown import outcome.`);
          }
        } catch {
          failed.push(`${email.subject}: could not import.`);
        }
        setImporting({ done: index + 1, total: emails.length });
      }
      setImportNote(
        `0 added · ${alreadyPresent} already present · ${reviews.length} need review · ${failed.length} failed. Confirm each reviewed email before it joins the app dataset.`,
      );
      setErrors(failed);
      if (reviews.length) setTriage(reviews);
      router.refresh();
      void refreshInventory();
    } catch (error) {
      setErrors([error instanceof Error ? error.message : "Could not import captured emails."]);
    } finally {
      setImporting(null);
    }
  }

  function advanceQueue() {
    setDrafts((queue) => {
      if (queue.length <= 1) setHandled(0);
      else setHandled((count) => count + 1);
      return queue.slice(1);
    });
  }

  /** Nothing is stored for a dismissed draft, but its email is remembered so import stops offering it. */
  async function dismissEmail(draft: Draft): Promise<string | null> {
    if (!draft.emailId) return null;
    try {
      const response = await fetch("/api/v1/competitive-intelligence/files/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ emailId: draft.emailId, action: "dismiss" }),
      });
      return response.ok ? null : await readError(response, "Could not dismiss.");
    } catch {
      return "Could not dismiss.";
    }
  }

  async function dismissDraft(draft: Draft): Promise<string | null> {
    const failure = await dismissEmail(draft);
    if (!failure) advanceQueue();
    return failure;
  }

  async function postArchive(id: string, action: "archive" | "restore"): Promise<boolean> {
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/files/${encodeURIComponent(id)}/archive`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!response.ok) setErrors([await readError(response, action === "archive" ? "Could not dismiss." : "Could not restore.")]);
      return response.ok;
    } catch {
      setErrors([action === "archive" ? "Could not dismiss." : "Could not restore."]);
      return false;
    }
  }

  async function archiveFiles(ids: string[]) {
    setErrors([]);
    const results = await Promise.all(ids.map((id) => postArchive(id, "archive")));
    if (ids.includes(active ?? "")) setActive(null);
    setSelected((current) => current.filter((id) => !ids.includes(id)));
    const done = results.filter(Boolean).length;
    setBulkNote(done === ids.length ? `${done} file${done === 1 ? "" : "s"} dismissed. They are kept, not deleted.` : `${done} of ${ids.length} files dismissed; the others could not be dismissed. Nothing was deleted.`);
    if (results.some(Boolean)) router.refresh();
    filesRegion.current?.focus();
  }

  async function restoreFile(id: string) {
    setErrors([]);
    if (await postArchive(id, "restore")) router.refresh();
  }

  async function deleteForever(row: DatasetFileRow) {
    setErrors([]);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/files/${encodeURIComponent(row.id)}`, { method: "DELETE" });
      if (!response.ok) setErrors([await readError(response, "Could not delete.")]);
      else router.refresh();
    } catch {
      setErrors(["Could not delete."]);
    }
    setConfirmDelete(null);
  }

  // Manual review never requests AI; assistance is a separate explicit action in the review dialog.
  async function continueTriage(decisions: Record<string, "review" | "dismiss">): Promise<string | null> {
    const items = triage ?? [];
    const keyed = items.map((draft, index) => ({ draft, key: draft.emailId ?? `${draft.name}-${index}` }));
    const dismissed = keyed.filter((item) => decisions[item.key] === "dismiss");
    const kept = keyed.filter((item) => decisions[item.key] !== "dismiss");
    const failures = (await Promise.all(dismissed.map((item) => dismissEmail(item.draft)))).filter(Boolean);
    if (failures.length) return failures[0];
    setTriage(null);
    setHandled(0);
    setDrafts((queue) => [...queue, ...kept.map((item) => item.draft)]);
    void refreshInventory();
    router.refresh();
    return null;
  }

  async function confirm(draft: Draft, decisions: CompareStatus["decisions"]): Promise<string | null> {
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
          fields: draft.fields ?? { documentType: "", product: "", sourceUrl: "" },
          review: decisions,
          ...(draft.release ? { releaseNote: draft.release } : {}),
          ...(draft.emailId ? { emailId: draft.emailId, shareWithDataset: true } : {}),
          file: { name: draft.name, type: draft.type, pages: draft.pages, sender: draft.sender, sourceHtml: draft.sourceHtml, asset: draft.asset ?? null, textReady: draft.textReady },
        }),
      });
      if (!response.ok) return await readError(response, "Could not add the file.");
      const { evidenceId, status } = (await response.json()) as { evidenceId: string; status: string };
      if (!evidenceId || (status !== "added" && status !== "already_present")) return "The server did not confirm the import outcome. Refresh captured emails before retrying; your review is unchanged.";
      setImportNote(`${status === "already_present" ? "0 added · 1 already present" : "1 added · 0 already present"} · ${Math.max(0, drafts.length - 1)} left to review · 0 failed on this confirmation.`);
      void refreshInventory();
      advanceQueue();
      void open(evidenceId);
      router.refresh();
      return null;
    } catch {
      return "Could not add the file.";
    }
  }

  async function open(id: string, trigger?: HTMLButtonElement) {
    if (trigger) {
      previewTrigger.current = trigger;
      if (active === id) previewRegion.current?.focus();
      else focusPreview.current = true;
    }
    setActive(id);
    setUrlParam("file", id);
    if (id !== active) { setTab(null); setUrlParam("preview", null); }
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
      return true;
    } catch {
      setLabelOverrides((all) => {
        const next = { ...all };
        if (before) next[id] = before;
        else delete next[id];
        return next;
      });
      setErrors(["Labels could not be saved."]);
      return false;
    }
  }

  async function bulkAdd(label: string) {
    const saves: Promise<boolean>[] = [];
    for (const row of rows) {
      const labels = labelsOf(row);
      if (selected.includes(row.id) && !labels.includes(label)) saves.push(saveLabels(row.id, [...labels, label]));
    }
    const saved = (await Promise.all(saves)).filter(Boolean).length;
    setBulkNote(saves.length === 0 ? `Label “${label}” was already on every selected file.` : saved === saves.length ? `Label “${label}” added to ${saved} file${saved === 1 ? "" : "s"}.` : `Label “${label}” was added to ${saved} of ${saves.length} files; the rest could not be saved.`);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void ingest(Array.from(event.dataTransfer.files));
  }

  const allLabels = [...new Set([...SUGGESTED_LABELS, ...rows.flatMap(labelsOf)])];
  const companyOf = (id: string) => companies.find((company) => company.id === id);

  // Emails still waiting for the reviewer come first; imported and dismissed ones fold away.
  const isHandled = (email: ImportableEmail) => email.status === "already_present" || email.status === "dismissed";
  const openEmails = (inventory ?? []).filter((email) => !isHandled(email));
  const handledEmails = (inventory ?? []).filter(isHandled);
  const emailRow = (email: ImportableEmail) => (
    <li key={email.id} className="flex items-center justify-between gap-4 py-2 text-sm">
      <div className="min-w-0 flex-1"><p className="[overflow-wrap:anywhere]">{email.subject}</p><p className="text-xs text-ink-muted">{email.receivedAt.slice(0, 10)} · {email.status === "review" ? "proposed, not imported yet" : email.status === "already_present" ? "imported" : email.status.replaceAll("_", " ")}</p></div>
      {email.evidenceId ? <WorkingContextLink href={`/competitive-intelligence/evidence/${encodeURIComponent(email.evidenceId)}`} className="shrink-0 self-center text-brand-ink underline">Open imported evidence</WorkingContextLink>
        : email.status !== "dismissed" ? <Button variant="outlined" className="shrink-0 self-center" disabled={importing !== null || drafts.length > 0 || triage !== null} onClick={() => void importCaptured(email.id)}>{importing ? "Preparing…" : "Review email"}</Button> : null}
    </li>
  );
  return (
    <div className="min-w-0 space-y-4">
      {drafts.length > 0 ? (
        <ConfirmDialog
          key={`${drafts[0].name}-${drafts.length}`}
          drafts={drafts}
          companies={companies}
          progress={{ index: handled + 1, total: handled + drafts.length }}
          onConfirm={confirm}
          onDismiss={dismissDraft}
          onCancel={() => { setDrafts([]); setHandled(0); }}
        />
      ) : null}
      {triage && drafts.length === 0 ? <TriageDialog drafts={triage} onContinue={continueTriage} onCancel={() => setTriage(null)} /> : null}

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-5">
        <Card
          className="min-w-0 lg:col-span-3"
          title={`Files (${rangeLabel ?? shown.length})`}
          actions={
            <div className="flex flex-wrap items-end gap-3">
              <button
                type="button"
                aria-pressed={attention}
                disabled={!attentionCount && !attention}
                onClick={() => {
                  const next = new URL(fileReturnHref, "https://workspace.invalid").searchParams;
                  next.set("tab", "files");
                  if (attention) next.delete("attention"); else next.set("attention", "1");
                  next.delete("page");
                  router.push(`${pathname}?${next}`);
                }}
                className={`mb-0.5 rounded-full px-3 py-1 text-xs font-medium ${attention ? "bg-warning-tint text-warning" : "bg-subtle text-ink-muted hover:text-ink disabled:opacity-50"}`}
              >
                Files needing attention · {attentionCount}
              </button>
              <Select label="Type" value={type} onChange={(value) => { setType(value); setUrlParam("fileType", value === "All" ? null : value); }} options={typeOptions} />
            </div>
          }
        >
          <div ref={filesRegion} tabIndex={-1} role="region" aria-label="File list" className="min-w-0 rounded focus-visible:outline-2 focus-visible:outline-brand">
          <p role="status" className="sr-only">{selected.length > 0 ? `${selected.length} file${selected.length === 1 ? "" : "s"} selected. Bulk actions are above the list.` : bulkNote}</p>
          {bulkNote && selected.length > 0 ? <p role="status" className="mb-2 text-sm text-ink-muted">{bulkNote}</p> : null}
          {selected.length > 0 ? (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-brand-tint px-3 py-2 text-sm">
              <span className="font-medium text-brand-ink">{selected.length} selected</span>
              <LabelAdder options={allLabels} onAdd={bulkAdd} />
              <Button variant="outlined" onClick={() => void archiveFiles(selected)}>Dismiss selected</Button>
              <Button variant="text" onClick={() => setSelected([])}>Clear</Button>
            </div>
          ) : null}
          {shown.length ? (
            <div role="region" aria-label="Dataset files, scroll horizontally for all columns" tabIndex={0} className="relative max-w-full overflow-x-auto rounded focus-visible:outline-2 focus-visible:outline-brand">
              <table className="w-full min-w-[40rem] text-sm">
                <caption className="sr-only">Dataset files. Activate a filename to inspect its preview.</caption>
                <thead className="text-left text-xs text-ink-muted">
                  <tr><th scope="col" className="w-6"><input type="checkbox" aria-label="Select all files on this page" checked={shown.length > 0 && shown.every((row) => selected.includes(row.id))} onChange={(event) => setSelected(event.target.checked ? shown.map((row) => row.id) : [])} /></th><th scope="col" className="py-2">Name</th><th scope="col">Company</th><th scope="col">Status</th><th scope="col">Labels</th><th scope="col" className="w-20"><span className="sr-only">Actions</span></th></tr>
                </thead>
                <tbody>
                  {shown.map((row) => {
                    const labels = labelsOf(row);
                    const company = companyOf(row.companyId);
                    return (
                      <tr key={row.id} id={`file-${row.id}`} onClick={(event) => void open(row.id, event.currentTarget.querySelector<HTMLButtonElement>("button[aria-controls]") ?? undefined)} className={`cursor-pointer border-t border-line ${active === row.id ? "bg-brand-tint/60" : "hover:bg-subtle"}`}>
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
                          <button
                            type="button"
                            aria-label={`Preview ${row.name}`}
                            aria-controls={previewId}
                            aria-pressed={active === row.id}
                            className="max-w-full rounded align-middle text-left text-brand-ink [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                            onClick={(event) => { event.stopPropagation(); void open(row.id, event.currentTarget); }}
                          >{row.name}</button>
                          {row.status === "Unresolved" || row.status === "Failed" ? <StalledHint kind="analysis" /> : null}
                          {row.duplicateOf ? (
                            <p className="mt-0.5 text-xs text-warning" title={`Matches “${row.duplicateOf.title}”`}>
                              Possible duplicate of “{row.duplicateOf.title}”. Tick it to dismiss.
                            </p>
                          ) : null}
                        </td>
                        <td><CompanyChip id={row.companyId} name={row.companyName} self={company?.self} /></td>
                        <td><Pill tone={statusTone[row.status]}>{row.status}</Pill></td>
                        <td onClick={(event) => event.stopPropagation()}>
                          <div className="flex flex-wrap items-center gap-1">
                            {labels.map((label) => <Label key={label} onRemove={() => void saveLabels(row.id, labels.filter((item) => item !== label))}>{label}</Label>)}
                            <LabelAdder options={allLabels.filter((label) => !labels.includes(label))} onAdd={(label) => void saveLabels(row.id, [...labels, label])} />
                          </div>
                        </td>
                        <td onClick={(event) => event.stopPropagation()} className="text-right">
                          <div className="flex flex-col items-end gap-1">
                            {row.status === "Unresolved" || row.status === "Failed" ? <RetryAnalysis id={row.id} primary /> : null}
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
              {rows.length || attention || type !== "All" ? "No files match these filters." : "No files yet. Drop an .eml, .pdf, .pptx or .md (release notes with their manifest.json) in Add files below to start the dataset."}
              {attention || type !== "All" ? (
                <> <button type="button" onClick={() => {
                  setType("All");
                  setUrlParam("fileType", null);
                  if (attention) {
                    const next = new URL(fileReturnHref, "https://workspace.invalid").searchParams;
                    next.delete("attention"); next.delete("fileType"); next.delete("page");
                    router.push(`${pathname}?${next}`);
                  }
                }} className="text-brand-ink hover:underline">Clear filters</button></>
              ) : null}
            </p>
          )}
          </div>
          {pagination ? <div className="mt-3">{pagination}</div> : null}
        </Card>

        <Card className="min-w-0 lg:col-span-2" title="Preview">
          <div id={previewId} ref={previewRegion} role="region" aria-label={current ? `Preview ${current.name}` : "File preview"} tabIndex={-1} className="min-w-0 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
          {current ? (
            <div className="min-w-0 space-y-3">
              <Button variant="text" onClick={() => {
                if (previewTrigger.current?.isConnected) previewTrigger.current.focus();
                else filesRegion.current?.focus();
              }}>Back to file list</Button>
              <h3 className="font-medium [overflow-wrap:anywhere]">{current.name}</h3>
              {current.status === "Unresolved" || current.status === "Failed" ? <div className="space-y-2 rounded border border-warning p-2"><StalledHint kind="analysis" /><RetryAnalysis id={current.id} primary /></div> : null}
              <WorkingContextLink href={`/competitive-intelligence/evidence/${encodeURIComponent(current.id)}`} currentHref={fileReturnHref} className="text-sm text-brand-ink underline">Open evidence and processing details</WorkingContextLink>
              {current.type === "web" ? <LinkedDocumentsPanel key={current.id} evidenceId={current.id} returnHref={fileReturnHref} /> : null}
              <FileTile id={current.id} name={current.originalName ?? current.name} type={String(preview && typeof preview === "object" ? preview.metadata.type ?? current.type : current.type)} pages={Number(preview && typeof preview === "object" ? preview.metadata.pages ?? 1 : 1)} asset={preview && typeof preview === "object" ? preview.asset : null} />
              <Tabs label="Preview" tabs={(["Source", "Markdown", "Metadata"] as const).map((id) => ({ id, label: id }))} value={tab} onChange={(value) => { setTab(value); setUrlParam("preview", value); }} />
              {preview === "loading" || !preview ? <p role="status" className="text-sm text-ink-muted">Loading preview…</p> : null}
              {preview === "error" ? <div><p role="alert" className="text-sm text-danger">The preview could not be loaded.</p><Button variant="outlined" onClick={() => { previewRegion.current?.focus(); void open(current.id); }}>Retry preview</Button></div> : null}
              {preview && typeof preview === "object" ? (
                <>
                  {tab === "Markdown" ? <pre tabIndex={0} role="region" aria-label="File Markdown" className="max-h-[32rem] max-w-full overflow-auto whitespace-pre-wrap rounded font-mono text-xs leading-relaxed text-ink [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-brand">{preview.markdown}</pre> : null}
                  {tab === "Source" ? (
                    preview.sourceHtml ? <SourceFrame html={preview.sourceHtml} /> : (
                      <p className="text-sm text-ink-muted">
                        {preview.asset
                          ? "The original binary file is retained. Use Open in new tab or Download above; Markdown shows its extracted text."
                          : preview.originalUrl
                          ? <>Captured from <a href={preview.originalUrl} target="_blank" rel="noreferrer" className="text-brand-ink hover:underline">the original page</a>.</>
                          : "The original file is not stored; the Markdown is the preserved text."}
                      </p>
                    )
                  ) : null}
                  {tab === "Metadata" ? (
                    <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm [overflow-wrap:anywhere]">
                      {([
                        ["Company", current.companyName],
                        ["Document title", current.name],
                        ["Original filename", current.originalName ?? "Not recorded"],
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
          </div>
        </Card>
      </div>

      <p className="text-xs text-ink-muted">Text ready means readable evidence is stored, not that AI analysis, statements, insights or accepted events have been reviewed. For failed, unresolved or review-needed files, open the evidence record to inspect processing and recovery actions.</p>
      <details open={rows.length === 0 || converting > 0 || drafts.length > 0 || importing !== null || triage !== null || Boolean(importNote) || errors.length > 0 || skipped.length > 0 || (inventory?.some((email) => !isHandled(email)) ?? false)} className="group space-y-4">
        <summary className="cursor-pointer text-sm font-medium text-brand-ink">Add files and captured emails</summary>
        <div className="mt-4 space-y-4">
      <Card
        title={(
          <>
            <span>Convert content into dataset</span>
            <span className="flex flex-wrap items-center gap-1.5" aria-label="Accepted formats and what each file becomes">
              <FormatChip emoji="📧" tone="muted">.eml</FormatChip>
              <FormatChip emoji="📄" tone="muted">.pdf</FormatChip>
              <FormatChip emoji="📊" tone="muted">.pptx</FormatChip>
              <FormatChip emoji="📝" tone="muted">.md</FormatChip>
              <span aria-hidden="true" className="px-0.5 text-ink-muted">→</span>
              <FormatChip emoji="📝">Markdown</FormatChip>
              <FormatChip emoji="📦">Source</FormatChip>
              <FormatChip emoji="🏷️">Metadata</FormatChip>
            </span>
          </>
        )}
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
            accept=".eml,.pdf,.pptx,.md,.markdown,.json"
            className="hidden"
            onChange={(event) => { void ingest(Array.from(event.target.files ?? [])); event.target.value = ""; }}
          />
          <div className="min-w-0 flex-1 basis-64">
            <p className="font-medium text-ink">
              {converting ? `Converting ${converting} file${converting > 1 ? "s" : ""} to Markdown…` : (
                <>Drop files here or <button type="button" onClick={() => input.current?.click()} className="text-brand-ink underline underline-offset-2">browse</button></>
              )}
            </p>
            <p className="text-sm text-ink-muted">Each file is converted, then you confirm its company, labels and any conflict before it joins the dataset.</p>
            <p className="text-xs text-ink-muted">Release-notes .md entries can be uploaded with their manifest.json; stored or unchanged entries are skipped and listed.</p>
            {importNote ? <p role="status" className="mt-1 text-sm text-ink">{importNote}</p> : null}
            {skipped.length ? <div role="status" className="mt-1 text-sm text-ink-muted"><p>{skipped.length} skipped, nothing to add:</p><ul className="list-disc pl-5">{skipped.map((note) => <li key={note}>{note}</li>)}</ul></div> : null}
            {errors.map((message) => <p key={message} role="alert" className="mt-1 text-sm text-danger">{message}</p>)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {emailCapture ? <a href="/settings?tab=intake" className="text-sm text-brand-ink hover:underline">Capture address</a> : null}
            <Button disabled={converting > 0} onClick={() => input.current?.click()}>Upload files</Button>
          </div>
        </div>
      </Card>

      <div id="captured-emails">
        <Card
          title={`Captured emails · ${inventory ? `${openEmails.length} to review` : "your account"}`}
          actions={<div className="flex flex-wrap items-center justify-end gap-2">
            {openEmails.length > 1 ? (
              <Button variant="outlined" disabled={importing !== null || drafts.length > 0 || triage !== null} onClick={() => void importCaptured()}>
                {importing ? `Preparing ${importing.done}/${importing.total}…` : `Review all ${openEmails.length}`}
              </Button>
            ) : null}
            <Button variant="text" onClick={() => void refreshInventory()}>Refresh received emails</Button>
          </div>}
        >
          <p className="text-sm text-ink-muted">Emails sent to your capture address. Review one to copy its text into the dataset; raw emails stay private.</p>
          {inventoryError ? <p role="alert" className="mt-2 text-sm text-danger">{inventoryError} Use Refresh received emails to retry; no empty inbox is assumed.</p> : null}
          {!inventory && !inventoryError ? <p role="status">Loading received emails…</p> : null}
          {inventory && !inventoryError ? <>
            {openEmails.length ? (
              <ul className="mt-3 divide-y divide-line">{openEmails.map(emailRow)}</ul>
            ) : <p role="status" className="mt-3 text-sm">Nothing to review. New emails appear here after Refresh received emails.</p>}
            {handledEmails.length ? (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-ink-muted">
                  {handledEmails.length} handled · {inventory.filter((email) => email.status === "already_present").length} imported · {inventory.filter((email) => email.status === "dismissed").length} dismissed (newest 100 emails)
                </summary>
                <ul className="mt-2 max-h-64 divide-y divide-line overflow-auto">{handledEmails.map(emailRow)}</ul>
              </details>
            ) : null}
          </> : null}
        </Card>
      </div>
        </div>
      </details>

      <Card
        title={`Archive (${archivedRows.length})`}
        actions={<Button variant="text" onClick={() => setShowArchive(!showArchive)}>{showArchive ? "Hide" : "Show"}</Button>}
      >
        <p className="text-sm text-ink-muted">Dismissed files are kept here and left out of every analysis, statement and export. Restore one, or delete it permanently.</p>
        {showArchive ? (
          archivedRows.length ? (
            <ul className="mt-3 divide-y divide-line">
              {archivedRows.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  <span className="mr-1 rounded bg-subtle px-1 font-mono text-[10px] uppercase">{row.type}</span>
                  <span className="min-w-0 flex-1 truncate">{row.name}</span>
                  <CompanyChip id={row.companyId} name={row.companyName} self={companyOf(row.companyId)?.self} />
                  <Button variant="outlined" onClick={() => void restoreFile(row.id)}>Restore</Button>
                  <Button variant="text" onClick={() => setConfirmDelete(row)}>Delete permanently</Button>
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-sm text-ink-muted">Nothing is archived.</p>
        ) : null}
        {showArchive && archivePagination ? <div className="mt-3">{archivePagination}</div> : null}
      </Card>

      {confirmDelete ? (
        <Modal
          open
          onClose={() => setConfirmDelete(null)}
          title="Delete permanently?"
          footer={
            <>
              <Button variant="text" onClick={() => setConfirmDelete(null)}>Cancel</Button>
              <Button onClick={() => void deleteForever(confirmDelete)}>Delete permanently</Button>
            </>
          }
        >
          <p className="text-sm text-ink-muted">“{confirmDelete.name}” and everything derived only from it will be removed. This cannot be undone.</p>
        </Modal>
      ) : null}
    </div>
  );
}
