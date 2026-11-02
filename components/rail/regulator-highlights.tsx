"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { regulatorExamplePrompts } from "../../lib/regulators-view";
import { evidenceIdOf } from "../../lib/statements";
import { Button, Card } from "./primitives";

type Message =
  | { role: "user"; text: string }
  | { role: "ai"; text: string; citations?: string[]; tone?: "normal" | "warning"; ask?: { question: string; state: "open" | "declined" | "running" | "done" }; sources?: { url: string; title: string }[]; evidenceId?: string | null };

type AnswerBody = { status?: string; answer?: string; citations?: string[]; sources?: { url: string; title: string }[]; evidenceId?: string | null; error?: string };

export function RegulatorHighlights({ companyId, regulatorName, disabled = false }: { companyId: string; regulatorName: string; disabled?: boolean }) {
  const [messages, setMessages] = useState<Message[]>([{
    role: "ai",
    text: `Ask about ${regulatorName}'s recent activity. Answers come only from what has been collected about it, with sources. If the collected data can't answer, I'll ask before searching its official channels.`,
  }]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const endpoint = `/api/v1/competitive-intelligence/companies/${companyId}/chat`;

  const scroll = () => queueMicrotask(() => log.current?.scrollTo({ top: log.current.scrollHeight }));

  async function post(question: string, search: boolean): Promise<AnswerBody> {
    const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, search }) });
    const body = (await response.json()) as AnswerBody;
    if (!response.ok) throw new Error(body.error ?? "The question could not be answered.");
    return body;
  }

  async function send(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setInput("");
    setBusy(true);
    setMessages((all) => [...all, { role: "user", text }]);
    try {
      const body = await post(text, false);
      setMessages((all) => [...all, {
        role: "ai",
        text: body.answer ?? "",
        citations: body.citations,
        tone: body.status === "unresolved" ? "warning" : "normal",
        ask: body.status === "needs_search" ? { question: text, state: "open" } : undefined,
      }]);
    } catch (caught) {
      setMessages((all) => [...all, { role: "ai", text: caught instanceof Error ? caught.message : "The question could not be answered.", tone: "warning" }]);
    } finally {
      setBusy(false);
      scroll();
    }
  }

  function setAsk(index: number, state: "declined" | "running" | "done") {
    setMessages((all) => all.map((message, position) => (position === index && message.role === "ai" && message.ask ? { ...message, ask: { ...message.ask, state } } : message)));
  }

  async function searchChannels(index: number, question: string) {
    setAsk(index, "running");
    setBusy(true);
    try {
      const body = await post(question, true);
      setAsk(index, "done");
      setMessages((all) => [...all, {
        role: "ai",
        text: body.answer ?? "",
        sources: body.sources,
        evidenceId: body.evidenceId,
        tone: body.status === "completed" ? "normal" : "warning",
      }]);
    } catch (caught) {
      setAsk(index, "done");
      setMessages((all) => [...all, { role: "ai", text: caught instanceof Error ? caught.message : "The search could not be completed.", tone: "warning" }]);
    } finally {
      setBusy(false);
      scroll();
    }
  }

  return (
    <Card title="Regulator highlights">
      <div ref={log} className="mb-3 max-h-[28rem] space-y-2 overflow-y-auto" aria-live="polite">
        {messages.map((message, index) => (
          <div key={index} className={message.role === "user" ? "ml-8 rounded-lg bg-brand-tint p-3 text-sm text-brand-ink" : `mr-8 rounded-lg p-3 text-sm ${message.tone === "warning" ? "bg-warning-tint text-warning" : "bg-subtle text-ink"}`}>
            {message.role === "ai" && message.evidenceId ? <p className="mb-1 text-xs text-ink-muted">From a search of the official channels · secondary evidence, not yet reviewed</p> : null}
            <p className="whitespace-pre-wrap">{message.text}</p>
            {message.role === "ai" && message.citations?.length ? (
              <p className="mt-2 flex flex-wrap gap-1.5 text-xs text-ink-muted">
                Sources:
                {message.citations.map((id, position) => {
                  const evidenceId = evidenceIdOf(id);
                  return evidenceId ? <Link prefetch={false} key={id} href={`/competitive-intelligence/evidence/${evidenceId}`} className="rounded bg-surface px-1.5 py-0.5 text-brand-ink hover:underline">Source {position + 1}</Link> : null;
                })}
              </p>
            ) : null}
            {message.role === "ai" && message.sources?.length ? (
              <ul className="mt-2 space-y-0.5 text-xs">
                {message.sources.map((source) => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer" className="text-brand-ink hover:underline">{source.title} ↗</a></li>)}
              </ul>
            ) : null}
            {message.role === "ai" && message.evidenceId ? <p className="mt-2 text-xs"><Link prefetch={false} href={`/competitive-intelligence/evidence/${message.evidenceId}`} className="text-brand-ink hover:underline">Open the stored report</Link></p> : null}
            {message.role === "ai" && message.ask ? (
              <div className="mt-3 border-t border-line pt-3">
                {message.ask.state === "open" ? (
                  <>
                    <p className="text-sm text-ink">Search {regulatorName}&apos;s official channels for this? It uses a web search limited to its own website and data sources, and counts toward your AI spend.</p>
                    <div className="mt-2 flex gap-2">
                      <Button disabled={busy} onClick={() => void searchChannels(index, message.ask!.question)}>Yes, search</Button>
                      <Button variant="outlined" disabled={busy} onClick={() => setAsk(index, "declined")}>No thanks</Button>
                    </div>
                  </>
                ) : message.ask.state === "running" ? <p className="text-sm text-ink-muted">Searching official channels…</p>
                  : message.ask.state === "declined" ? <p className="text-sm text-ink-muted">No search was run.</p> : null}
              </div>
            ) : null}
          </div>
        ))}
        {busy && !messages.some((message) => message.role === "ai" && message.ask?.state === "running") ? <p className="mr-8 rounded-lg bg-subtle p-3 text-sm text-ink-muted">Reading what has been collected…</p> : null}
      </div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {regulatorExamplePrompts(regulatorName).map((example) => (
          <button key={example} type="button" disabled={busy || disabled} onClick={() => void send(example)} className="rounded-full border border-line-strong px-2.5 py-0.5 text-left text-xs text-ink-muted hover:text-ink disabled:opacity-50">{example}</button>
        ))}
      </div>
      <form onSubmit={(event) => { event.preventDefault(); void send(input); }} className="flex gap-2">
        <input
          value={input}
          maxLength={500}
          disabled={disabled}
          onChange={(event) => setInput(event.target.value)}
          placeholder={`Ask about ${regulatorName}`}
          aria-label="Your question"
          className="h-9 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink placeholder:text-ink-muted"
        />
        <Button type="submit" disabled={busy || disabled || !input.trim()}>Send</Button>
      </form>
    </Card>
  );
}
