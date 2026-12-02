"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import type { AssistantQuestion } from "../../lib/competitive-intelligence/assistant-questions";
import { Button, Card } from "./primitives";

// One question at a time. Skipping only moves on for now; answering saves it for good.
export function AssistantQuestionsPanel({ questions }: { questions: AssistantQuestion[] }) {
  const router = useRouter();
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = questions.filter((question) => !done.has(question.key));
  const current = open[0];
  const coverageLink = <Link prefetch={false} href="/dataset?tab=sources&view=coverage" className="text-brand-ink underline">Dataset, Sources, Coverage</Link>;
  if (!current) return <Card><p className="text-sm text-ink-muted">Nothing to ask you right now. Gaps against your own company that a search can fill are in {coverageLink}.</p></Card>;

  function next() {
    setDone(new Set([...done, current.key]));
    setAnswer(""); setError(null);
  }

  async function save() {
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/assistant/questions", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: current.key, question: current.text, answer }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "The answer wasn't saved. Retry.");
      next();
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The answer wasn't saved. Retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={`${current.companyName} · ${open.length} question${open.length === 1 ? "" : "s"} left`}>
      <p className="text-base text-ink">{current.text}</p>
      <p className="mt-1 text-sm text-ink-muted">{current.context}</p>
      <label className="mt-3 block text-sm">Your answer
        <textarea aria-label="Your answer" disabled={busy} maxLength={1200} value={answer} onChange={(event) => setAnswer(event.target.value)} className="mt-1 block min-h-24 w-full rounded border border-line-strong bg-surface p-2" />
      </label>
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button disabled={busy || !answer.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save answer"}</Button>
        <Button variant="text" disabled={busy} onClick={next}>Skip for now</Button>
      </div>
      <p className="mt-3 text-xs text-ink-muted">Answers are saved as notes that future extraction for this company reads. Answering doesn&apos;t file or reject the item; use the review queue for that. Gaps a search can fill are in {coverageLink}.</p>
    </Card>
  );
}
