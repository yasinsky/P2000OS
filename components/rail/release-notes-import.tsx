"use client";

import { useRef, useState } from "react";
import { Button, Card } from "./primitives";

interface ImportResult {
  created: number; duplicates: number; newVersions: number;
  malformed: Array<{ fileName: string; error: string }>;
  eventHints: Array<{ date: string; description: string; sourceUrl: string }>;
}

const field = "rounded border border-line bg-surface p-2 text-sm text-ink";

// Captured release-notes Markdown files (frontmatter) plus an optional manifest.json. New entries become
// `release notes` evidence deduplicated by content_hash; with a manifest only changed entries are added.
export function ReleaseNotesImport({ companies }: { companies: Array<{ id: string; name: string }> }) {
  const input = useRef<HTMLInputElement>(null);
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [count, setCount] = useState(0);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    const selected = [...(input.current?.files ?? [])];
    setPending(true); setError(null); setResult(null);
    try {
      const manifestFile = selected.find((file) => file.name.toLowerCase() === "manifest.json");
      const notes = selected.filter((file) => file !== manifestFile && /\.(md|markdown)$/i.test(file.name));
      if (!notes.length) throw new Error("Choose at least one Markdown release-notes file.");
      const files = await Promise.all(notes.map(async (file) => ({ fileName: file.name, text: await file.text() })));
      const response = await fetch("/api/v1/competitive-intelligence/doc-discovery/release-notes", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ companyId, files, manifest: manifestFile ? await manifestFile.text() : undefined }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The import could not be completed.");
      setResult(data);
    } catch (e) { setError(e instanceof Error ? e.message : "The import could not be completed."); } finally { setPending(false); }
  }

  if (!companies.length) return null;
  return (
    <Card title="Import release-notes files">
      <p className="mb-3 text-sm text-ink-muted">Markdown entries with frontmatter (<code>id, vendor, type, product, source_url, published, last_edited, content_hash</code>) and an optional <code>manifest.json</code>. Entries become release-notes evidence, skipping content already stored; with a manifest only new or changed entries are added. Files that cannot be read are listed, never skipped silently.</p>
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="grid gap-1">Organisation
          <select className={field} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </label>
        <label className="grid gap-1">Files
          <input ref={input} type="file" multiple accept=".md,.markdown,.json" className={field} onChange={(e) => setCount(e.target.files?.length ?? 0)} />
        </label>
        <Button disabled={pending || !count || !companyId} onClick={submit}>{pending ? "Importing…" : "Import"}</Button>
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
      {result ? (
        <div role="status" className="mt-3 text-sm">
          <p>{result.created} added ({result.newVersions} as new version{result.newVersions === 1 ? "" : "s"}), {result.duplicates} already stored, {result.malformed.length} could not be read.</p>
          {result.malformed.length ? <ul className="mt-2 list-disc pl-5 text-danger">{result.malformed.map((m) => <li key={m.fileName}>{m.fileName}: {m.error}</li>)}</ul> : null}
          {result.eventHints.length ? <p className="mt-2 text-ink-muted">{result.eventHints.length} dated release{result.eventHints.length === 1 ? "" : "s"} can be reviewed as Timeline events.</p> : null}
        </div>
      ) : null}
    </Card>
  );
}
