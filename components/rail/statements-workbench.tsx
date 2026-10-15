"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { CI_TAXONOMY } from "../../lib/competitive-intelligence/types";
import { lensMatches } from "../../lib/personas/lens";
import type { Statement } from "../../lib/statements";
import { DismissButton } from "./archive-controls";
import { Select, Switch } from "./interactive";
import { Button, Card, CompanyChip, Pill } from "./primitives";

type Company = { id: string; name: string; self?: boolean };
type Source = { id: string; title: string; companyId: string; companyName: string };
type Message =
  | { role: "user"; text: string }
  | { role: "ai"; text: string; citations?: string[]; unresolved?: boolean };

const themeLabel = new Map<string, string>(CI_TAXONOMY.map(([slug, label]) => [slug, label]));
const INTRO = "Ask a question about the statements in scope. Add your own context to make future answers more precise.";
const EXAMPLES = ["How does pricing differ?", "What security claims are made?"];

export function StatementsWorkbench({ sources, statements, companies, lens }: {
  sources: Source[];
  statements: Statement[];
  companies: Company[];
  lens: { title: string; terms: string[] } | null;
}) {
  const [enabled, setEnabled] = useState<string[]>(sources.map((source) => source.id));
  const [q, setQ] = useState("");
  const [theme, setTheme] = useState("All");
  const [narrow, setNarrow] = useState(true);
  const [messages, setMessages] = useState<Message[]>([{ role: "ai", text: INTRO }]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLDivElement>(null);

  const companyOf = (id: string) => companies.find((company) => company.id === id);
  const themes = [...new Set(statements.flatMap((statement) => statement.themes))].sort();
  const filtered = statements
    .filter((statement) => enabled.includes(statement.evidenceId))
    .filter((statement) => theme === "All" || statement.themes.includes(theme))
    .filter((statement) => !q.trim() || statement.text.toLowerCase().includes(q.trim().toLowerCase()));
  const rows = filtered
    .map((statement) => ({ statement, matches: lens ? lensMatches(lens.terms, statement.text) : [] }))
    .sort((left, right) => right.matches.length - left.matches.length);
  const pool = narrow ? rows.map((row) => row.statement) : statements;
  const poolSources = new Set(pool.map((statement) => statement.evidenceId)).size;

  async function send(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setInput("");
    setBusy(true);
    setMessages((all) => [...all, { role: "user", text }]);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: text, statementIds: pool.map((statement) => statement.id) }),
      });
      const body = (await response.json()) as { status?: string; answer?: string; citations?: string[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? "The question could not be answered.");
      setMessages((all) => [...all, { role: "ai", text: body.answer ?? "", citations: body.citations, unresolved: body.status !== "completed" }]);
    } catch (caught) {
      setMessages((all) => [...all, { role: "ai", text: caught instanceof Error ? caught.message : "The question could not be answered.", unresolved: true }]);
    } finally {
      setBusy(false);
      queueMicrotask(() => log.current?.scrollTo({ top: log.current.scrollHeight }));
    }
  }

  const statementById = new Map(statements.map((statement) => [statement.id, statement]));

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <Card className="lg:col-span-3" title={`Sources (${enabled.length}/${sources.length})`}>
        {sources.length ? (
          <ul className="space-y-3">
            {sources.map((source) => (
              <li key={source.id}>
                <label className="flex items-start gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={enabled.includes(source.id)}
                    onChange={() => setEnabled(enabled.includes(source.id) ? enabled.filter((id) => id !== source.id) : [...enabled, source.id])}
                  />
                  <span className="min-w-0">
                    <span className="block truncate">{source.title}</span>
                    <CompanyChip id={source.companyId} name={source.companyName} self={companyOf(source.companyId)?.self} />
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-ink-muted">No sources yet. Add files in Dataset to start.</p>}
      </Card>

      <Card className="lg:col-span-5" title={`Statement repository (${rows.length})`}>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <input
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search statements…"
            aria-label="Search statements"
            className="h-9 min-w-40 flex-1 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink placeholder:text-ink-muted"
          />
          <Select label="Theme" value={theme} onChange={setTheme} options={[{ value: "All", label: "All" }, ...themes.map((slug) => ({ value: slug, label: themeLabel.get(slug) ?? slug }))]} />
        </div>
        {lens ? <p className="mb-3 text-xs text-brand-ink">Persona lens: {lens.title}. Statements that mention their priorities come first.</p> : null}
        {rows.length ? (
          <ul className="divide-y divide-line">
            {rows.map(({ statement, matches }) => (
              <li key={statement.id} className="py-3">
                <p className="text-sm text-ink">{statement.text}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                  <CompanyChip id={statement.companyId} name={statement.companyName} self={companyOf(statement.companyId)?.self} />
                  {statement.themes.slice(0, 3).map((slug) => <Pill key={slug}>{themeLabel.get(slug) ?? slug}</Pill>)}
                  <Link href={`/competitive-intelligence/evidence/${statement.evidenceId}`} className="hover:underline">Source</Link>
                  {matches.length ? <span className="text-brand-ink">Matches: {matches.slice(0, 4).join(", ")}</span> : null}
                  <DismissButton entity="statement" id={statement.id} text={statement.text} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-8 text-center text-sm text-ink-muted">
            {statements.length ? "No statements match these filters." : "No statements yet. Add files in Dataset to start."}
            {statements.length ? <> <button type="button" onClick={() => { setTheme("All"); setQ(""); setEnabled(sources.map((source) => source.id)); }} className="text-brand-ink hover:underline">Clear filters</button></> : null}
          </p>
        )}
      </Card>

      <Card className="lg:col-span-4" title="Ask about the evidence">
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-ink">Use current filters</p>
            <p className="truncate text-xs text-ink-muted">{narrow ? `${rows.length} statements · ${poolSources} sources` : `All ${statements.length} statements, filters ignored`}</p>
          </div>
          <Switch checked={narrow} onChange={setNarrow} label="Use current filters" />
        </div>
        <div ref={log} className="mb-3 max-h-96 space-y-2 overflow-y-auto" aria-live="polite">
          {messages.map((message, index) => (
            <div key={index} className={message.role === "user" ? "ml-8 rounded-lg bg-brand-tint p-3 text-sm text-brand-ink" : `mr-8 rounded-lg p-3 text-sm ${"unresolved" in message && message.unresolved ? "bg-warning-tint text-warning" : "bg-subtle text-ink"}`}>
              <p className="whitespace-pre-wrap">{message.text}</p>
              {"citations" in message && message.citations?.length ? (
                <p className="mt-2 flex flex-wrap gap-1.5 text-xs text-ink-muted">
                  Sources:
                  {message.citations.map((id) => {
                    const cited = statementById.get(id);
                    return cited
                      ? <Link key={id} href={`/competitive-intelligence/evidence/${cited.evidenceId}`} className="rounded bg-surface px-1.5 py-0.5 text-brand-ink hover:underline">{cited.companyName} · {cited.sourceTitle.slice(0, 32)}</Link>
                      : null;
                  })}
                </p>
              ) : null}
            </div>
          ))}
          {busy ? <p className="mr-8 rounded-lg bg-subtle p-3 text-sm text-ink-muted">Reading the statements…</p> : null}
        </div>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {EXAMPLES.map((example) => <button key={example} type="button" disabled={busy} onClick={() => void send(example)} className="rounded-full border border-line-strong px-2.5 py-0.5 text-xs text-ink-muted hover:text-ink disabled:opacity-50">{example}</button>)}
        </div>
        <form onSubmit={(event) => { event.preventDefault(); void send(input); }} className="flex gap-2">
          <input
            value={input}
            maxLength={500}
            onChange={(event) => setInput(event.target.value)}
            placeholder="e.g. How does pricing differ?"
            aria-label="Your question"
            className="h-9 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink placeholder:text-ink-muted"
          />
          <Button type="submit" disabled={busy || !input.trim() || !pool.length}>Send</Button>
        </form>
      </Card>
    </div>
  );
}
