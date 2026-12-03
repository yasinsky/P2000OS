"use client";

import { WorkingContextLink as Link } from "./working-context-link";
import { useEffect, useRef, useState } from "react";
import type { TimelineInput } from "../../lib/chat-event-session";
import { browserSessionStore, loadAskSession, saveAskSession } from "../../lib/ask-session";
import { CI_TAXONOMY } from "../../lib/competitive-intelligence/types";
import { lensMatches } from "../../lib/personas/lens";
import type { Statement, StatementSource } from "../../lib/statements";
import type { ReadingTask } from "../../lib/competitive-intelligence/evidence-chat";
import { knowledgeCompanyIds, type ScopeCompany } from "../../lib/scope";
import { selectedSourceIds, statementReturnHref, type StatementFilters } from "../../lib/statement-filters";
import { MAX_CHAT_STATEMENTS, chatCoverageText, planChatInput, type ChatCoverage } from "../../lib/chat-coverage";
import { DismissButton } from "./archive-controls";
import { Modal, Select, Switch } from "./interactive";
import { Button, Card, CompanyChip, Pill } from "./primitives";
import { EvidenceGapSearch } from "./evidence-gap-search";
import { ChatTimelineCandidates } from "./chat-timeline-candidates";

type Company = ScopeCompany;
type Source = { id: string; title: string; companyId: string; companyName: string };
type Message =
  | { role: "user"; text: string }
  | { role: "ai"; text: string; citations?: string[]; unresolved?: boolean; coverage?: ChatCoverage; references?: Statement[]; originHref?: string; question?: string; task?: ReadingTask; timelineInput?: { statements: Statement[]; scope?: string; marketContext: boolean; autoStart: boolean } };

const themeLabel = new Map<string, string>(CI_TAXONOMY.map(([slug, label]) => [slug, label]));
const INTRO = "Ask a question about the statements in scope. Add your own context to make future answers more precise.";
const EXAMPLES = ["How does pricing differ?", "What security claims are made?"];

export function StatementsWorkbench({ sources: initialSources, statements: initialStatements, companies, lens, initialFilters, returnHref, scope, marketContext = true, sessionKey }: {
  sources: Source[];
  statements: Statement[];
  companies: Company[];
  lens: { title: string; terms: string[] } | null;
  initialFilters: StatementFilters;
  returnHref: string;
  scope?: string;
  marketContext?: boolean;
  /** Where this tab keeps the conversation (includes the workspace id); absent means do not keep it. */
  sessionKey?: string;
}) {
  const [capturedSources, setCapturedSources] = useState<StatementSource[]>([]);
  const [capturedStatements, setCapturedStatements] = useState<Statement[]>([]);
  const companyIds = knowledgeCompanyIds(scope, companies, marketContext);
  const inScope = (companyId: string) => companyIds.includes(companyId);
  const sources = [...new Map([...initialSources, ...capturedSources.filter((source) => inScope(source.companyId) && capturedStatements.some((statement) => statement.evidenceId === source.id))].map((source) => [source.id, source])).values()];
  const statements = [...new Map([...initialStatements, ...capturedStatements.filter((statement) => inScope(statement.companyId))].map((statement) => [statement.id, statement])).values()];
  const [readingIds, setReadingIds] = useState<string[] | null>(null);
  const [task, setTask] = useState<ReadingTask>("question");
  const [suggestTimeline, setSuggestTimeline] = useState(false);
  const [findTimeline, setFindTimeline] = useState<TimelineInput | null>(null);
  const [searchQuestion, setSearchQuestion] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string[]>([]);
  const searchPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (searchQuestion !== null) searchPanel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [searchQuestion]);
  const [selection, setSelection] = useState<string[] | null>(initialFilters.sources);
  const enabled = selectedSourceIds(selection, sources.map((source) => source.id));
  const [q, setQ] = useState(initialFilters.q);
  const [theme, setTheme] = useState(initialFilters.theme);
  const [narrow, setNarrow] = useState(true);
  const [messages, setMessages] = useState<Message[]>([{ role: "ai", text: INTRO }]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  // A cited excerpt opens here first, so the answer stays on screen; the full evidence page is one click further.
  const [preview, setPreview] = useState<{ statement: Statement; originHref?: string } | null>(null);
  const log = useRef<HTMLDivElement>(null);
  // Resume this tab's conversation after a reload or a visit to an evidence page; saved after every change.
  const restored = useRef(false);
  useEffect(() => {
    if (!sessionKey) return;
    const snapshot = loadAskSession<Message>(browserSessionStore(), sessionKey);
    if (snapshot) { setMessages(snapshot.messages); setInput(snapshot.input); setReadingIds(snapshot.readingIds); setFindTimeline(snapshot.timelineInput ?? null); }
    restored.current = true;
  }, [sessionKey]);
  useEffect(() => {
    if (!sessionKey || !restored.current) return;
    saveAskSession(browserSessionStore(), sessionKey, { messages, input, readingIds, timelineInput: findTimeline }, messages.length <= 1);
  }, [sessionKey, messages, input, readingIds, findTimeline]);
  const currentHref = statementReturnHref(returnHref, { q, theme, sentiment: "All", sources: selection });

  const companyOf = (id: string) => companies.find((company) => company.id === id);
  const themes = [...new Set(statements.flatMap((statement) => statement.themes))].sort();
  const filtered = statements
    .filter((statement) => enabled.includes(statement.evidenceId))
    .filter((statement) => theme === "All" || statement.themes.includes(theme))
    .filter((statement) => !q.trim() || statement.text.toLowerCase().includes(q.trim().toLowerCase()));
  const rows = filtered
    .map((statement) => ({ statement, matches: lens ? lensMatches(lens.terms, statement.text) : [] }))
    .sort((left, right) => right.matches.length - left.matches.length);
  const pool = (narrow ? rows.map((row) => row.statement) : statements).filter((statement) => readingIds === null || readingIds.includes(statement.id));
  const plan = planChatInput(pool);

  async function send(question: string, readingTask: ReadingTask = task) {
    const text = question.trim();
    if (!text || busy) return;
    setInput("");
    setBusy(true);
    setMessages((all) => [...all, { role: "user", text }]);
    const requestedCoverage = plan.coverage;
    try {
      const response = await fetch("/api/v1/competitive-intelligence/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: text, scope, marketContext, task: readingTask, statementIds: plan.statements.map((statement) => statement.id) }),
      });
      const body = (await response.json()) as { status?: string; answer?: string; citations?: string[]; error?: string; coverage?: ChatCoverage };
      if (!response.ok) throw new Error(body.error ?? "The question could not be answered.");
      if (!body.answer || !body.coverage || body.coverage.included !== requestedCoverage.included) throw new Error("The answer coverage could not be verified. Refresh and try again.");
      const message: Message = {
        role: "ai", text: body.answer, citations: body.citations, unresolved: body.status !== "completed",
        coverage: { ...requestedCoverage, included: body.coverage.included, sources: body.coverage.sources },
        references: plan.statements.filter((statement) => body.citations?.includes(statement.id)), originHref: currentHref, question: text, task: readingTask,
        ...(body.status === "completed" && plan.statements.length ? { timelineInput: { statements: plan.statements, scope, marketContext, autoStart: suggestTimeline } } : {}),
      };
      setMessages((all) => [...all, message]);
    } catch (caught) {
      setMessages((all) => [...all, { role: "ai", text: caught instanceof Error ? caught.message : "The question could not be answered.", unresolved: true, question: text, task: readingTask }]);
    } finally {
      setBusy(false);
      queueMicrotask(() => log.current?.scrollTo({ top: log.current.scrollHeight }));
    }
  }

  function selectForReading(id: string) {
    setReadingIds((current) => [...new Set([...(current ?? []), id])]);
  }

  function captured(newSources: StatementSource[], newStatements: Statement[]) {
    setCapturedSources((current) => [...current, ...newSources]);
    setCapturedStatements((current) => [...current, ...newStatements]);
    setSelection(newSources.map((source) => source.id));
    setReadingIds(null); setQ(""); setTheme("All"); setNarrow(true);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <Card className="lg:col-span-3" title={`Sources (${enabled.length}/${sources.length})`}>
        {selection !== null ? <p role="status" className="mb-3 text-xs text-ink-muted">Selected sources only. <button type="button" onClick={() => setSelection(null)} className="text-brand-ink underline">Use all sources</button></p> : null}
        {sources.length ? (
          <ul className="space-y-3">
            {sources.map((source) => (
              <li key={source.id}>
                <label className="flex items-start gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={enabled.includes(source.id)}
                    onChange={() => setSelection((current) => {
                      const ids = current ?? sources.map((item) => item.id);
                      return ids.includes(source.id) ? ids.filter((id) => id !== source.id) : [...ids, source.id];
                    })}
                  />
                  <span className="min-w-0">
                    <span className="block truncate">{source.title}</span>
                    <CompanyChip id={source.companyId} name={source.companyName} self={companyOf(source.companyId)?.self} />
                    {companyOf(source.companyId)?.category === "industry_governance" ? <span className="block text-xs text-ink-muted">Regulatory market context</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-ink-muted">No sources yet. Add files in Dataset to start.</p>}
      </Card>

      <Card className="lg:col-span-5" title="Excerpts">
        <details open={readingIds !== null || q !== "" || undefined}>
        <summary className="mb-3 cursor-pointer text-sm text-ink-muted">Browse {rows.length} excerpts to choose what to read</summary>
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
                <label className="mb-1 flex items-center gap-2 text-xs text-ink-muted"><input type="checkbox" aria-label={`Select excerpt: ${statement.text}`} checked={readingIds?.includes(statement.id) ?? false} onChange={(event) => event.target.checked ? selectForReading(statement.id) : setReadingIds((current) => (current ?? []).filter((id) => id !== statement.id))} />Select for reading</label>
                <p className="text-sm text-ink">{statement.text}</p>
                {companyOf(statement.companyId)?.category === "industry_governance" ? <p className="mt-1 text-xs text-ink-muted">Regulatory market context · <Link prefetch={false} href={`/dataset?tab=regulators&update=${encodeURIComponent(statement.evidenceId)}&market=1`} className="text-brand-ink underline">Open regulatory update</Link></p> : null}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                  <CompanyChip id={statement.companyId} name={statement.companyName} self={companyOf(statement.companyId)?.self} />
                  {statement.themes.slice(0, 3).map((slug) => <Pill key={slug}>{themeLabel.get(slug) ?? slug}</Pill>)}
                  <Link prefetch={false} href={`/competitive-intelligence/evidence/${statement.evidenceId}`} currentHref={currentHref} className="hover:underline">Source</Link>
                  {matches.length ? <span className="text-brand-ink">Matches: {matches.slice(0, 4).join(", ")}</span> : null}
                  <DismissButton entity="statement" id={statement.id} text={statement.text} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-8 text-center text-sm text-ink-muted">
            {statements.length ? "No statements match these filters." : "No statements yet. Add files in Dataset to start."}
            {statements.length ? <> <button type="button" onClick={() => { setTheme("All"); setQ(""); setSelection(null); }} className="text-brand-ink hover:underline">Clear filters</button></> : null}
          </p>
        )}
        </details>
      </Card>

      <Card className="lg:col-span-4" title="Ask about the evidence">
        <p className="mb-2 text-xs text-ink-muted">Answers use only stored excerpts and cite them. Up to $0.05 per question.</p>
        <div ref={log} className="mb-3 max-h-96 space-y-2 overflow-y-auto" aria-live="polite">
          {messages.map((message, index) => (
            <div key={index} className={message.role === "user" ? "ml-8 rounded-lg bg-brand-tint p-3 text-sm text-brand-ink" : `mr-8 rounded-lg p-3 text-sm ${"unresolved" in message && message.unresolved ? "bg-warning-tint text-warning" : "bg-subtle text-ink"}`}>
              <p className="whitespace-pre-wrap">{message.text}</p>
              {"coverage" in message && message.coverage ? <p className="mt-2 text-xs text-ink-muted">{chatCoverageText(message.coverage, message.unresolved ? "unresolved" : "completed")} Coverage is fixed to the input for this question, not your current filters.</p> : null}
              {"citations" in message && message.citations?.length ? (
                <p className="mt-2 flex flex-wrap gap-1.5 text-xs text-ink-muted">
                  Sources:
                  {message.citations.map((id) => {
                    const cited = message.references?.find((statement) => statement.id === id);
                    return cited
                      ? <button type="button" key={id} onClick={() => setPreview({ statement: cited, originHref: message.originHref })} className="rounded bg-surface px-1.5 py-0.5 text-brand-ink hover:underline">{cited.companyName} · {cited.sourceTitle.slice(0, 32)}</button>
                      : null;
                  })}
                </p>
              ) : null}
              {"question" in message && message.question ? <div className="mt-2 space-y-2">
                {!message.citations?.length ? <p className="text-xs">No supporting citations were returned. This is not a supported finding; narrow the question or fill the evidence gap.</p> : null}
                <Button variant="text" onClick={() => setSearchQuestion(message.question ?? "")}>Search for missing evidence</Button>
                {message.unresolved ? <Button variant="text" disabled={busy} onClick={() => void send(message.question ?? "", message.task)}>Retry reading with current selection</Button> : null}
                {message.task === "statements" && !message.unresolved ? <div className="space-y-2">
                  <p className="text-xs">Statement candidates are verbatim stored excerpts. Review relevance; using one only selects it for the next reading task. Existing Statements remain derived from evidence—no paraphrase is saved as a claim.</p>
                  {message.references?.filter((statement) => !rejected.includes(`${index}:${statement.id}`)).map((statement) => <div key={statement.id} className="rounded border border-line p-2">
                    <blockquote className="text-sm">{statement.text}</blockquote>
                    <Link prefetch={false} href={`/competitive-intelligence/evidence/${statement.evidenceId}`} currentHref={message.originHref} className="text-xs text-brand-ink underline">{statement.companyName} · {statement.sourceTitle}</Link>
                    <div className="mt-1 flex flex-wrap gap-1"><Button variant="outlined" onClick={() => { selectForReading(statement.id); setNarrow(false); }}>Use excerpt for reading</Button><Button variant="text" onClick={() => { setRejected((current) => [...current, `${index}:${statement.id}`]); setReadingIds((current) => current === null ? null : current.filter((id) => id !== statement.id)); }}>Reject candidate</Button></div>
                  </div>)}
                </div> : null}
                {message.timelineInput ? <ChatTimelineCandidates sessionKey={sessionKey} statements={message.timelineInput.statements} scope={message.timelineInput.scope} marketContext={message.timelineInput.marketContext} question={message.question} autoStart={message.timelineInput.autoStart} /> : null}
              </div> : null}
            </div>
          ))}
          {busy ? <p className="mr-8 rounded-lg bg-subtle p-3 text-sm text-ink-muted">Reading the statements…</p> : null}
        </div>
        <Modal open={Boolean(preview)} onClose={() => setPreview(null)} title={preview ? `${preview.statement.companyName} · ${preview.statement.sourceTitle}` : "Source"}>
          {preview ? (
            <div className="space-y-3">
              <blockquote className="border-l-2 border-line-strong pl-3 text-sm text-ink">“{preview.statement.text}”</blockquote>
              <p className="text-xs text-ink-muted">A verbatim excerpt stored from this source.</p>
              <Link prefetch={false} href={`/competitive-intelligence/evidence/${preview.statement.evidenceId}`} currentHref={preview.originHref} className="text-sm text-brand-ink underline">Open the full evidence page →</Link>
            </div>
          ) : null}
        </Modal>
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
          <Button type="submit" disabled={busy || !input.trim()}>Send</Button>
        </form>
        <details className="mt-3" open={readingIds !== null || task !== "question" || suggestTimeline || plan.coverage.eligible > plan.coverage.included}>
          <summary className="cursor-pointer text-xs font-medium text-brand-ink">Reading options and coverage</summary>
          <div className="mt-3">
          <p className="mb-2 text-xs text-ink-muted">Reading sends only the disclosed stored excerpts to an approved confidential AI provider through the existing router (standard tier, up to $0.05 per task). Ordinary questions never search the web. Interpretations are not source Statements.</p>
        <label id="evidence-reading" className="mb-2 block text-sm">Reading task
          <select aria-label="Reading task" value={task} disabled={busy} onChange={(event) => { const value = event.target.value; if (value === "question" || value === "summarize" || value === "compare" || value === "statements") setTask(value); }} className="ml-2 rounded border border-line-strong bg-surface p-1">
            <option value="question">Answer a question</option><option value="summarize">Summarize selected excerpts</option><option value="compare">Compare supported claims</option><option value="statements">Propose supporting Statements</option>
          </select>
        </label>
        <label className="mb-2 flex items-start gap-2 text-xs"><input type="checkbox" checked={suggestTimeline} disabled={busy} onChange={(event) => setSuggestTimeline(event.target.checked)} />Also suggest Timeline candidates alongside the answer (optional confidential AI; up to $0.08 per organisation, {new Set(plan.statements.map((statement) => statement.companyId)).size} selected; up to ${(new Set(plan.statements.map((statement) => statement.companyId)).size * 0.08).toFixed(2)} extra). Saved as proposals only; review before accepting.</label>
        {readingIds !== null ? <p role="status" className="mb-2 text-xs">{pool.length} selected excerpts eligible under current filters. <button type="button" className="text-brand-ink underline" onClick={() => setReadingIds(null)}>Use all eligible excerpts</button></p> : null}
        {capturedSources.length ? <p className="mb-2 text-xs text-ink-muted">{capturedSources.length} reviewed source(s) loaded in this session in addition to the paged source list.</p> : null}
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-ink">Use current filters</p>
            <p className="text-xs text-ink-muted">{chatCoverageText(plan.coverage)}</p>
            {plan.coverage.eligible > plan.coverage.included && readingIds === null ? (
              <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-ink">
                Only {plan.coverage.included} of {plan.coverage.eligible} will be read. Focus the answer on one company:
                {plan.coverage.companies.map((company) => (
                  <button key={company.id} type="button" disabled={busy} className="rounded-full bg-subtle px-2 py-0.5 text-brand-ink underline" onClick={() => setReadingIds(pool.filter((statement) => statement.companyId === company.id).slice(0, MAX_CHAT_STATEMENTS).map((statement) => statement.id))}>
                    {company.name} ({Math.min(company.eligible, MAX_CHAT_STATEMENTS)}{company.eligible > MAX_CHAT_STATEMENTS ? ` of ${company.eligible}` : ""})
                  </button>
                ))}
              </p>
            ) : null}
            <p className="text-xs text-ink-muted">{narrow ? "Current filters and display order." : "All statements on this page; local filters ignored, source order retained."} {pool.length > MAX_CHAT_STATEMENTS ? `Only the first ${MAX_CHAT_STATEMENTS} will be read. Narrow filters to focus the answer; this is not exhaustive.` : ""}</p>
          </div>
          <Switch checked={narrow} onChange={setNarrow} label="Use current filters" />
        </div>
          </div>
        </details>
        <div className="mt-3 flex flex-wrap gap-2"><Button variant="outlined" disabled={busy} onClick={() => setSearchQuestion(input)}>Fill a gap with public search</Button><Button variant="outlined" disabled={busy || !plan.statements.length} onClick={() => setFindTimeline({ statements: plan.statements, scope, marketContext, question: input.trim() || "Find dated occurrences, deadlines and effective dates in these selected excerpts." })}>Find timeline candidates</Button></div>
      </Card>
      {findTimeline ? <Card className="lg:col-span-12"><ChatTimelineCandidates sessionKey={sessionKey} key={JSON.stringify([findTimeline.question, findTimeline.scope, findTimeline.marketContext, findTimeline.statements.map((statement) => statement.id)])} {...findTimeline} /></Card> : null}
      {searchQuestion !== null ? <div ref={searchPanel} className="lg:col-span-12"><EvidenceGapSearch key={`${scope}:${marketContext}:${searchQuestion}`} companies={companies.filter((company) => company.status !== "archived" && inScope(company.id))} scope={scope} marketContext={marketContext} initialQuestion={searchQuestion} onCaptured={captured} onClose={() => setSearchQuestion(null)} /></div> : null}
    </div>
  );
}
