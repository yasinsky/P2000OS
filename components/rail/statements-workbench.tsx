"use client";

import { WorkingContextLink as Link } from "./working-context-link";
import { useEffect, useRef, useState } from "react";
import { CI_TAXONOMY } from "../../lib/competitive-intelligence/types";
import { lensMatches } from "../../lib/personas/lens";
import { MAX_SENTIMENT_STATEMENTS, SENTIMENTS, SENTIMENT_BATCH_SIZE, SENTIMENT_MAX_COST_PER_BATCH_USD, type Sentiment, type SentimentRecord } from "../../lib/statement-sentiment";
import type { Statement, StatementSource } from "../../lib/statements";
import type { ReadingTask } from "../../lib/competitive-intelligence/evidence-chat";
import { knowledgeCompanyIds, type ScopeCompany } from "../../lib/scope";
import { selectedSourceIds, statementReturnHref, type StatementFilters } from "../../lib/statement-filters";
import { MAX_CHAT_STATEMENTS, chatCoverageText, planChatInput, type ChatCoverage } from "../../lib/chat-coverage";
import { DismissButton } from "./archive-controls";
import { Modal, Select, Switch } from "./interactive";
import { Button, Card, CompanyChip, Pill, type PillTone } from "./primitives";
import { EvidenceGapSearch } from "./evidence-gap-search";
import { ChatTimelineCandidates } from "./chat-timeline-candidates";

type Company = ScopeCompany;
type Source = { id: string; title: string; companyId: string; companyName: string };
type Message =
  | { role: "user"; text: string }
  | { role: "ai"; text: string; citations?: string[]; unresolved?: boolean; coverage?: ChatCoverage; references?: Statement[]; originHref?: string; question?: string; task?: ReadingTask; timelineInput?: { statements: Statement[]; scope?: string; marketContext: boolean; autoStart: boolean } };

const themeLabel = new Map<string, string>(CI_TAXONOMY.map(([slug, label]) => [slug, label]));
const sentimentTone: Record<Sentiment, PillTone> = { positive: "success", neutral: "neutral", negative: "danger", mixed: "warning" };
const sentimentName = (label: Sentiment) => label.charAt(0).toUpperCase() + label.slice(1);
const INTRO = "Ask a question about the statements in scope. Add your own context to make future answers more precise.";
const EXAMPLES = ["How does pricing differ?", "What security claims are made?"];

export function StatementsWorkbench({ sources: initialSources, statements: initialStatements, companies, lens, sentiments, initialFilters, returnHref, scope, marketContext = true }: {
  sources: Source[];
  statements: Statement[];
  companies: Company[];
  lens: { title: string; terms: string[] } | null;
  /** Stored sentiment labels by statement key. */
  sentiments: Record<string, SentimentRecord>;
  initialFilters: StatementFilters;
  returnHref: string;
  scope?: string;
  marketContext?: boolean;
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
  const [findTimeline, setFindTimeline] = useState<{ statements: Statement[]; scope?: string; question: string; marketContext: boolean } | null>(null);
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
  const [sentimentFilter, setSentimentFilter] = useState(initialFilters.sentiment);
  const [overrides, setOverrides] = useState<Record<string, SentimentRecord | null>>({});
  const [analyse, setAnalyse] = useState<{ stage: "closed" | "counting" | "confirm" | "running"; pending: number; batches: number } >({ stage: "closed", pending: 0, batches: 0 });
  const [analyseNote, setAnalyseNote] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([{ role: "ai", text: INTRO }]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const currentHref = statementReturnHref(returnHref, { q, theme, sentiment: sentimentFilter, sources: selection });

  const companyOf = (id: string) => companies.find((company) => company.id === id);
  const themes = [...new Set(statements.flatMap((statement) => statement.themes))].sort();
  const sentimentOf = (statement: Statement): SentimentRecord | null =>
    statement.key in overrides ? overrides[statement.key] : sentiments[statement.key] ?? null;
  const filtered = statements
    .filter((statement) => enabled.includes(statement.evidenceId))
    .filter((statement) => theme === "All" || statement.themes.includes(theme))
    .filter((statement) => !q.trim() || statement.text.toLowerCase().includes(q.trim().toLowerCase()))
    .filter((statement) => {
      if (sentimentFilter === "All") return true;
      const label = sentimentOf(statement)?.label;
      return sentimentFilter === "none" ? !label : label === sentimentFilter;
    });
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
    setReadingIds(null); setQ(""); setTheme("All"); setSentimentFilter("All"); setNarrow(true);
  }

  const unlabelledInView = rows.filter((row) => !sentimentOf(row.statement)).length;

  async function openAnalyse() {
    setAnalyseNote(null);
    setAnalyse({ stage: "counting", pending: 0, batches: 0 });
    try {
      const response = await fetch("/api/v1/competitive-intelligence/statements/sentiment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ statementIds: rows.map((row) => row.statement.id), dryRun: true }),
      });
      if (!response.ok) throw new Error("count failed");
      const body = (await response.json()) as { pending: number; batches: number };
      setAnalyse({ stage: body.pending ? "confirm" : "closed", pending: body.pending, batches: body.batches });
      if (!body.pending) setAnalyseNote("Every statement in view already has a sentiment.");
    } catch {
      setAnalyse({ stage: "closed", pending: 0, batches: 0 });
      setAnalyseNote("Could not prepare the analysis. Try again shortly.");
    }
  }

  async function runAnalyse() {
    setAnalyse((state) => ({ ...state, stage: "running" }));
    try {
      const response = await fetch("/api/v1/competitive-intelligence/statements/sentiment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ statementIds: rows.map((row) => row.statement.id) }),
      });
      const body = (await response.json()) as { labels?: Record<string, SentimentRecord>; labelled?: number; unresolved?: number; reason?: string | null; error?: string };
      if (!response.ok) throw new Error(body.error ?? "The analysis failed.");
      const byId = new Map(statements.map((statement) => [statement.id, statement]));
      setOverrides((current) => {
        const next = { ...current };
        for (const [id, record] of Object.entries(body.labels ?? {})) {
          const statement = byId.get(id);
          if (statement && !(current[statement.key]?.source === "user")) next[statement.key] = record;
        }
        return next;
      });
      setAnalyseNote(`Labelled ${body.labelled ?? 0} statement${body.labelled === 1 ? "" : "s"}.${body.unresolved ? ` ${body.unresolved} could not be labelled${body.reason ? `: ${body.reason}` : "."}` : ""} Labels are AI suggestions; correct any that look wrong.`);
    } catch (caught) {
      setAnalyseNote(caught instanceof Error ? caught.message : "The analysis failed.");
    } finally {
      setAnalyse({ stage: "closed", pending: 0, batches: 0 });
    }
  }

  async function correct(statement: Statement, value: string) {
    const previous = statement.key in overrides ? overrides[statement.key] : sentiments[statement.key] ?? null;
    const next = value ? ({ label: value as Sentiment, source: "user", confidence: null } as SentimentRecord) : null;
    setOverrides((current) => ({ ...current, [statement.key]: next }));
    try {
      const response = await fetch("/api/v1/competitive-intelligence/statements/sentiment", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ statementId: statement.id, label: value || null }),
      });
      if (!response.ok) throw new Error("save failed");
    } catch {
      setOverrides((current) => ({ ...current, [statement.key]: previous }));
      setAnalyseNote("That sentiment could not be saved.");
    }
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
          <Select label="Sentiment" value={sentimentFilter} onChange={setSentimentFilter} options={[{ value: "All", label: "All" }, ...SENTIMENTS.map((label) => ({ value: label, label: sentimentName(label) })), { value: "none", label: "Not analysed" }]} />
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Button variant="outlined" disabled={!unlabelledInView || analyse.stage !== "closed"} onClick={() => void openAnalyse()}>
            {analyse.stage === "counting" ? "Preparing…" : `Analyse sentiment · ${unlabelledInView}`}
          </Button>
          {analyseNote ? <p role="status" className="text-xs text-ink-muted">{analyseNote}</p> : null}
        </div>
        {lens ? <p className="mb-3 text-xs text-brand-ink">Persona lens: {lens.title}. Statements that mention their priorities come first.</p> : null}
        {rows.length ? (
          <ul className="divide-y divide-line">
            {rows.map(({ statement, matches }) => (
              <li key={statement.id} className="py-3">
                <label className="mb-1 flex items-center gap-2 text-xs text-ink-muted"><input type="checkbox" aria-label={`Select excerpt: ${statement.text}`} checked={readingIds?.includes(statement.id) ?? false} onChange={(event) => event.target.checked ? selectForReading(statement.id) : setReadingIds((current) => (current ?? []).filter((id) => id !== statement.id))} />Select for reading</label>
                <p className="text-sm text-ink">{statement.text}</p>
                {companyOf(statement.companyId)?.category === "industry_governance" ? <p className="mt-1 text-xs text-ink-muted">Regulatory market context · <Link href={`/dataset?tab=regulators&update=${encodeURIComponent(statement.evidenceId)}&market=1`} className="text-brand-ink underline">Open regulatory update</Link></p> : null}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                  <CompanyChip id={statement.companyId} name={statement.companyName} self={companyOf(statement.companyId)?.self} />
                  {statement.themes.slice(0, 3).map((slug) => <Pill key={slug}>{themeLabel.get(slug) ?? slug}</Pill>)}
                  <Link href={`/competitive-intelligence/evidence/${statement.evidenceId}`} currentHref={currentHref} className="hover:underline">Source</Link>
                  <SentimentControl record={sentimentOf(statement)} onChange={(value) => void correct(statement, value)} />
                  {matches.length ? <span className="text-brand-ink">Matches: {matches.slice(0, 4).join(", ")}</span> : null}
                  <DismissButton entity="statement" id={statement.id} text={statement.text} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-8 text-center text-sm text-ink-muted">
            {statements.length ? "No statements match these filters." : "No statements yet. Add files in Dataset to start."}
            {statements.length ? <> <button type="button" onClick={() => { setTheme("All"); setQ(""); setSentimentFilter("All"); setSelection(null); }} className="text-brand-ink hover:underline">Clear filters</button></> : null}
          </p>
        )}
      </Card>

      <Card className="lg:col-span-4" title="Ask about the evidence">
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
                      ? <Link key={id} href={`/competitive-intelligence/evidence/${cited.evidenceId}`} currentHref={message.originHref} className="rounded bg-surface px-1.5 py-0.5 text-brand-ink hover:underline">{cited.companyName} · {cited.sourceTitle.slice(0, 32)}</Link>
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
                    <Link href={`/competitive-intelligence/evidence/${statement.evidenceId}`} currentHref={message.originHref} className="text-xs text-brand-ink underline">{statement.companyName} · {statement.sourceTitle}</Link>
                    <div className="mt-1 flex flex-wrap gap-1"><Button variant="outlined" onClick={() => { selectForReading(statement.id); setNarrow(false); }}>Use excerpt for reading</Button><Button variant="text" onClick={() => { setRejected((current) => [...current, `${index}:${statement.id}`]); setReadingIds((current) => current === null ? null : current.filter((id) => id !== statement.id)); }}>Reject candidate</Button></div>
                  </div>)}
                </div> : null}
                {message.timelineInput ? <ChatTimelineCandidates statements={message.timelineInput.statements} scope={message.timelineInput.scope} marketContext={message.timelineInput.marketContext} question={message.question} autoStart={message.timelineInput.autoStart} /> : null}
              </div> : null}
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
          <Button type="submit" disabled={busy || !input.trim()}>Send</Button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2"><Button variant="outlined" disabled={busy} onClick={() => setSearchQuestion(input)}>Fill a gap with public search</Button><Button variant="outlined" disabled={busy || !plan.statements.length} onClick={() => setFindTimeline({ statements: plan.statements, scope, marketContext, question: input.trim() || "Find dated occurrences, deadlines and effective dates in these selected excerpts." })}>Find timeline candidates</Button></div>
      </Card>
      {findTimeline ? <Card className="lg:col-span-12"><ChatTimelineCandidates key={JSON.stringify([findTimeline.question, findTimeline.scope, findTimeline.marketContext, findTimeline.statements.map((statement) => statement.id)])} {...findTimeline} /></Card> : null}
      {searchQuestion !== null ? <div ref={searchPanel} className="lg:col-span-12"><EvidenceGapSearch key={`${scope}:${marketContext}:${searchQuestion}`} companies={companies.filter((company) => company.status !== "archived" && inScope(company.id))} scope={scope} marketContext={marketContext} initialQuestion={searchQuestion} onCaptured={captured} onClose={() => setSearchQuestion(null)} /></div> : null}
      <Modal
        open={analyse.stage === "confirm" || analyse.stage === "running"}
        onClose={() => { if (analyse.stage !== "running") setAnalyse({ stage: "closed", pending: 0, batches: 0 }); }}
        title="Analyse sentiment"
        footer={
          <>
            <Button variant="outlined" disabled={analyse.stage === "running"} onClick={() => setAnalyse({ stage: "closed", pending: 0, batches: 0 })}>Cancel</Button>
            <Button disabled={analyse.stage === "running"} onClick={() => void runAnalyse()}>{analyse.stage === "running" ? "Analysing…" : "Analyse"}</Button>
          </>
        }
      >
        <p className="text-sm text-ink">
          An AI model will label {analyse.pending} statement{analyse.pending === 1 ? "" : "s"} as positive, neutral, negative or mixed, judging only their text.
          {analyse.pending >= MAX_SENTIMENT_STATEMENTS ? ` This run covers the first ${MAX_SENTIMENT_STATEMENTS}; run it again for more.` : ""}
        </p>
        <p className="mt-2 text-sm text-ink-muted">
          It runs in {analyse.batches} batch{analyse.batches === 1 ? "" : "es"} of up to {SENTIMENT_BATCH_SIZE}, costing at most ${SENTIMENT_MAX_COST_PER_BATCH_USD.toFixed(2)} per batch, tracked in Dashboards. Labels are suggestions: you can correct any of them, and your corrections are never overwritten.
        </p>
      </Modal>
    </div>
  );
}

function SentimentControl({ record, onChange }: { record: SentimentRecord | null; onChange: (value: string) => void }) {
  return (
    <span className="inline-flex items-center gap-1" title={record ? (record.source === "user" ? "Set by you" : "AI suggestion") : "Not analysed"}>
      {record ? <Pill tone={sentimentTone[record.label]}>{sentimentName(record.label)}{record.source === "ai" ? " · AI" : ""}</Pill> : null}
      <select
        aria-label="Set sentiment"
        value={record?.label ?? ""}
        onChange={(event) => onChange(event.target.value)}
        className="rounded border border-dashed border-line-strong bg-transparent px-1 py-0.5 text-[11px] text-ink-muted"
      >
        <option value="">{record ? "Remove" : "+ Sentiment"}</option>
        {SENTIMENTS.map((label) => <option key={label} value={label}>{sentimentName(label)}</option>)}
      </select>
    </span>
  );
}
