"use client";

import { useState } from "react";
import { SWOT_QUADRANTS, MAX_FRAMEWORK_COMPANIES, frameworkMarkdown, type FrameworkLine, type FrameworkResult, type FrameworkTemplate } from "../../lib/competitive-intelligence/framework-format";
import { Button, Card, Pill } from "./primitives";

const inputClass = "mt-1 block h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm text-ink";

function Line({ line, result }: { line: FrameworkLine; result: FrameworkResult }) {
  return (
    <li className="py-1 text-sm text-ink">
      {line.text}{line.unreviewed ? <> <Pill tone="warning">AI, unreviewed</Pill></> : null}
      <span className="ml-1 text-xs text-ink-muted">{line.citations.map((key, index) => {
        const source = result.sources[key];
        return source?.href ? <a key={key} className="text-brand-ink underline" href={source.href} title={source.label}>[{index + 1}]</a> : <span key={key} title={source?.label}>[{index + 1}]</span>;
      })}</span>
    </li>
  );
}

export function FrameworksPanel({ companies }: { companies: { id: string; name: string; isSelf: boolean }[] }) {
  const [template, setTemplate] = useState<FrameworkTemplate>("swot");
  const [chosen, setChosen] = useState<string[]>(companies.filter((company) => company.isSelf).map((company) => company.id));
  const [axes, setAxes] = useState({ x: "", y: "" });
  const [result, setResult] = useState<FrameworkResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function run() {
    setBusy(true); setError(null); setResult(null); setCopied(false);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/assistant/frameworks", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ template, companyIds: chosen, axes }),
      });
      const body = await response.json() as FrameworkResult & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "This couldn't be built. Retry.");
      setResult(body);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "This couldn't be built. Retry.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!result) return;
    await navigator.clipboard.writeText(frameworkMarkdown(result));
    setCopied(true);
  }

  const toggle = (id: string) => setChosen(chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id]);
  const needsAxes = template === "quadrant" && (!axes.x.trim() || !axes.y.trim());
  return (
    <>
      <Card title="Build a framework">
        <label className="block text-xs font-medium text-ink-muted">Template
          <select aria-label="Template" value={template} disabled={busy} onChange={(event) => setTemplate(event.target.value as FrameworkTemplate)} className={inputClass}>
            <option value="swot">SWOT</option>
            <option value="quadrant">Two-axis quadrant</option>
          </select>
        </label>
        <fieldset className="mt-3">
          <legend className="text-xs font-medium text-ink-muted">Companies, up to {MAX_FRAMEWORK_COMPANIES}{template === "swot" ? ". The first one ticked is the subject" : ""}</legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{companies.map((company) => (
            <label key={company.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={busy} checked={chosen.includes(company.id)} onChange={() => toggle(company.id)} />{company.name}{company.isSelf ? " (you)" : ""}
            </label>
          ))}</div>
        </fieldset>
        {template === "quadrant" ? <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-ink-muted">Horizontal axis<input aria-label="Horizontal axis" maxLength={80} disabled={busy} value={axes.x} onChange={(event) => setAxes({ ...axes, x: event.target.value })} className={inputClass} /></label>
          <label className="text-xs font-medium text-ink-muted">Vertical axis<input aria-label="Vertical axis" maxLength={80} disabled={busy} value={axes.y} onChange={(event) => setAxes({ ...axes, y: event.target.value })} className={inputClass} /></label>
        </div> : null}
        <p className="mt-3 text-xs text-ink-muted">Runs one AI task over filed material only, usually a few cents, counted against your monthly cap. Nothing is saved.</p>
        <div className="mt-3"><Button disabled={busy || !chosen.length || chosen.length > MAX_FRAMEWORK_COMPANIES || needsAxes} onClick={() => void run()}>{busy ? "Building…" : "Build"}</Button></div>
        {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
      </Card>
      {result ? <Card title={result.title} actions={result.status === "completed" ? <Button variant="outlined" onClick={() => void copy()}>{copied ? "Copied" : "Copy as Markdown"}</Button> : undefined}>
        {result.message ? <p role="status" className="text-sm text-ink-muted">{result.message}</p> : null}
        {result.swot ? <div className="grid gap-4 sm:grid-cols-2">{SWOT_QUADRANTS.map(([key, label]) => (
          <section key={key} aria-label={label}>
            <h3 className="text-sm font-medium text-ink">{label}</h3>
            {result.swot![key].length ? <ul>{result.swot![key].map((line) => <Line key={line.text} line={line} result={result} />)}</ul> : <p className="text-sm text-ink-muted">Not known from the filed material.</p>}
          </section>
        ))}</div> : null}
        {result.axes && result.placements.length ? <>
          <div role="img" aria-label={`Quadrant of ${result.axes.x} by ${result.axes.y}`} className="relative mx-auto aspect-square w-full max-w-md border border-line-strong bg-subtle">
            <div className="absolute inset-y-0 left-1/2 border-l border-line" />
            <div className="absolute inset-x-0 top-1/2 border-t border-line" />
            {result.placements.map((placement) => <span key={placement.companyId} className="absolute -translate-x-1/2 translate-y-1/2 rounded-full bg-brand-tint px-2 py-0.5 text-xs text-brand-ink" style={{ left: `${placement.x}%`, bottom: `${placement.y}%` }}>{placement.companyName}</span>)}
          </div>
          <p className="mt-2 text-center text-xs text-ink-muted">Horizontal: {result.axes.x} · Vertical: {result.axes.y}. Positions are comparative judgments, not measurements.</p>
          <ul className="mt-3">{result.placements.map((placement) => <Line key={placement.companyId} line={{ ...placement, text: `${placement.companyName}: ${placement.text}` }} result={result} />)}</ul>
        </> : null}
        {result.gaps.length ? <section aria-label="Gaps" className="mt-4">
          <h3 className="text-sm font-medium text-ink">Gaps</h3>
          <ul className="list-disc pl-5 text-sm text-ink-muted">{result.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
        </section> : null}
      </Card> : null}
    </>
  );
}
