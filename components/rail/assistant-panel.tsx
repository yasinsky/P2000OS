"use client";

import { useState, type ReactNode } from "react";
import { ASSISTANT_VIEWS, type AssistantView } from "../../lib/exploration-view";
import { setUrlParam } from "../../lib/url-state";
import { Tabs } from "./interactive";

// One assistant panel: the evidence and regulator chats plus the questions and frameworks.
// (The gap check lives in Dataset, Sources, Coverage.) Views stay mounted so switching doesn't lose a conversation.
export function AssistantPanel({ initialView, questionCount, views }: {
  initialView: AssistantView;
  questionCount: number;
  views: Record<AssistantView, ReactNode>;
}) {
  const [view, setView] = useState(initialView);
  const labels: Record<AssistantView, string> = {
    chat: "Ask evidence",
    regulators: "Regulators",
    questions: questionCount ? `Questions for you (${questionCount})` : "Questions for you",
    frameworks: "Frameworks",
  };
  return (
    <div className="space-y-6">
      <Tabs label="Assistant" value={view} onChange={(next) => { setView(next); setUrlParam("view", next === "chat" ? null : next); }} tabs={ASSISTANT_VIEWS.map((id) => ({ id, label: labels[id] }))} />
      {ASSISTANT_VIEWS.map((id) => <div key={id} hidden={id !== view} className="space-y-6">{views[id]}</div>)}
    </div>
  );
}
