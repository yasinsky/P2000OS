import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { askSessionKey, loadAskSession, saveAskSession } from "../lib/ask-session";
import * as sessions from "../lib/chat-event-session";
import { deriveStatements } from "../lib/statements";
import { mergeCandidateResults, candidateResultSummary, candidateSessionKey, loadCandidateAttempts, saveCandidateAttempts, type ChatEventResult, type TimelineInput } from "../lib/chat-event-session";
import type { CiEvent } from "../lib/competitive-intelligence/events";
import { loadServerModule } from "./helpers/server-module";

function memory() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
}
const input: TimelineInput = { question: "What changed?", statements: [], scope: "acme", marketContext: false };
const id = "12345678-1234-1234-1234-123456789012";

test("standalone candidate selection survives a reload even without a chat conversation", () => {
  const store = memory();
  const key = askSessionKey("ws1", "acme", undefined);
  saveAskSession(store, key, { messages: [{ role: "ai", text: "Intro" }], input: "", readingIds: null, timelineInput: input }, true);
  assert.deepEqual(loadAskSession(store, key)?.timelineInput, input);
  const candidateKey = candidateSessionKey(key, input);
  assert.equal(saveCandidateAttempts(candidateKey, { acme: [id] }, store), true);
  assert.deepEqual(loadCandidateAttempts(candidateKey, store), { acme: [id] });
  assert.deepEqual(loadCandidateAttempts(candidateSessionKey(askSessionKey("ws2", "acme", undefined), input), store), {});
  assert.deepEqual(loadCandidateAttempts(candidateSessionKey(key, { ...input, question: "Another question" }), store), {});
  assert.deepEqual(loadCandidateAttempts(candidateSessionKey(key, { ...input, marketContext: true }), store), {});
});

test("unavailable and corrupt storage never claim recovery is available", () => {
  const store = memory();
  store.setItem("key", "not json");
  assert.deepEqual(loadCandidateAttempts("key", store), {});
  store.setItem("key", JSON.stringify({ acme: "invalid", other: id }));
  assert.deepEqual(loadCandidateAttempts("key", store), { other: [id] });
  assert.equal(saveCandidateAttempts("key", { acme: [id] }, null), false);
  assert.equal(saveCandidateAttempts("key", { acme: [id] }, { getItem: () => null, setItem: () => { throw new Error("quota"); } }), false);
});

const candidate: CiEvent = {
  id: "event-1", companyId: "acme", companyName: "Acme", companyCategory: "competitor", companyIsSelf: false, companyArchived: false,
  eventDate: "2026-03-12", datePrecision: "day", eventType: "release", appearanceRole: null, description: "Shipped Atlas",
  context: null, state: "proposed", origin: "extracted", manualNote: null, sourceUrl: null, confidence: 0.9,
  rationale: null, supersedesId: null, supersededById: null, relation: null, relatedEventId: null, operationId: "op-1", taskId: null, schemaVersion: null,
  rejectionReason: null, createdAt: "2026-03-12T00:00:00.000Z", reviewedAt: null, citations: [], dates: [],
};
const link = ({ children, href }: { children: ReactNode; href: string }) => createElement("a", { href }, children);
const { CandidateReview } = loadServerModule<typeof import("../components/rail/chat-timeline-candidates")>("components/rail/chat-timeline-candidates.tsx", {
  "./working-context-link": { WorkingContextLink: link },
});

test("recovered decisions render their actual outcomes and exact destinations instead of review controls", () => {
  const render = (patch: Partial<CiEvent>) => renderToStaticMarkup(createElement(CandidateReview, { candidate: { ...candidate, ...patch }, scope: "customer" }));
  const proposed = render({});
  assert.match(proposed, /Proposed · not on Timeline yet/);
  assert.match(proposed, /Reason if rejecting:/);
  const accepted = render({ state: "accepted", id: "corrected-2", description: "Corrected release" });
  assert.match(accepted, /Corrected release/);
  assert.match(accepted, /scope=acme&amp;event=corrected-2/);
  assert.doesNotMatch(accepted, /Reject candidate|Confirm add/);
  const rejected = render({ state: "rejected" });
  assert.match(rejected, /Rejected: not on the Timeline\. The decision is kept in history\./);
  assert.doesNotMatch(rejected, /View accepted event|Reject candidate|Add to Timeline/);
  const regulator = render({ state: "accepted", companyCategory: "industry_governance" });
  assert.match(regulator, /scope=customer&amp;event=event-1&amp;market=1/);
  const archived = render({ companyArchived: true });
  assert.match(archived, /Restore it before reviewing/);
  assert.doesNotMatch(archived, /Reject candidate|Add to Timeline/);
});

test("partial completion counts candidates, review decisions and unfinished organisations separately", () => {
  const base: ChatEventResult = { companyId: "acme", operationId: "op-1", status: "proposed", candidates: [candidate, { ...candidate, id: "a", state: "accepted" }, { ...candidate, id: "r", state: "rejected" }], rejections: [] };
  const summary = candidateResultSummary([base, { ...base, status: "unresolved", candidates: [] }, { ...base, status: "none", candidates: [] }, { ...base, status: "running", candidates: [] }]);
  assert.equal(summary, "1 proposed candidate · 1 accepted event · 1 rejected candidate · 1 organisation with no new candidates · 1 organisation running · 1 unfinished organisation");
});


test("retry recovery retains earlier saved decisions and replaces superseded proposals", () => {
  const earlier: ChatEventResult = { companyId: "acme", operationId: "first", status: "unresolved", candidates: [candidate], rejections: [] };
  const correction = { ...candidate, id: "corrected", state: "accepted" as const, supersedesId: candidate.id };
  const recovered = mergeCandidateResults([earlier], [{ ...earlier, candidates: [correction] }]);
  const retry = mergeCandidateResults(recovered, [{ ...earlier, operationId: "retry", status: "none", candidates: [] }]);
  assert.deepEqual(retry[0].candidates.map((event) => [event.id, event.state]), [["corrected", "accepted"]]);
  assert.equal(retry[0].operationId, "retry");
  const authoritative = { ...earlier, operationId: candidate.operationId!, candidates: [candidate] };
  const latest = { ...correction, id: "third-version", supersedesId: "intermediate-version" };
  const multipleCorrections = mergeCandidateResults([authoritative], [{ ...authoritative, candidates: [latest] }]);
  assert.deepEqual(multipleCorrections[0].candidates.map((event) => event.id), ["third-version"], "the authoritative operation snapshot replaces all older versions, even when intermediate versions were never seen");
  const store = memory();
  saveCandidateAttempts("key", { acme: [id, "aaaaaaaa-1234-1234-1234-123456789012"] }, store);
  assert.equal(loadCandidateAttempts("key", store).acme.length, 2, "return can retrieve both attempts from the server");
});


// Exercise the real panel's mount/request lifecycle without a browser or external provider.
function panelHarness(store: ReturnType<typeof memory>, fetcher: typeof fetch) {
  const slots: unknown[] = [];
  let cursor = 0;
  const effects: (() => unknown)[] = [];
  const useState = (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
    return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
  };
  const panelModule = loadServerModule<typeof import("../components/rail/chat-timeline-candidates")>("components/rail/chat-timeline-candidates.tsx", {
    react: { ...React, useState, useRef: (initial: unknown) => useState({ current: initial })[0], useEffect: (effect: () => unknown, deps: unknown[]) => {
      const index = cursor++;
      const before = slots[index] as unknown[] | undefined;
      if (!before || deps.some((value, i) => value !== before[i])) effects.push(effect);
      slots[index] = deps;
    } },
    "./working-context-link": { WorkingContextLink: link },
    "../../lib/chat-event-session": { ...sessions, loadCandidateAttempts: (key: string) => loadCandidateAttempts(key, store), saveCandidateAttempts: (key: string, attempts: sessions.CandidateAttempts) => saveCandidateAttempts(key, attempts, store) },
  }, { fetch: fetcher, queueMicrotask, setTimeout, clearTimeout });
  return async (props: React.ComponentProps<typeof panelModule.ChatTimelineCandidates>) => {
    cursor = 0;
    panelModule.ChatTimelineCandidates(props);
    effects.splice(0).forEach((effect) => effect());
    await new Promise<void>((resolve) => setImmediate(resolve));
    cursor = 0;
    return panelModule.ChatTimelineCandidates(props);
  };
}

test("restored auto-start panels only read status; a lost response never repeats extraction after remount", async () => {
  const store = memory();
  const sessionKey = askSessionKey("ws1", "acme", undefined);
  const statements = deriveStatements([{ id: "e1", companyId: "acme", companyName: "Acme", title: "News", content: "Acme released its enterprise product on 12 March 2026 for all customers." }]);
  const props = { ...input, statements, autoStart: true, sessionKey };
  const key = candidateSessionKey(sessionKey, props);
  const calls: string[] = [];
  let saved = false;
  const fetcher: typeof fetch = async (_url, init) => {
    const method = init?.method ?? "GET";
    calls.push(method);
    if (method === "POST") {
      assert.equal(loadCandidateAttempts(key, store).acme.length, 1, "reference is saved before the network request");
      saved = true;
      throw new Error("Response lost after server saved work");
    }
    assert.equal(saved, true);
    return Response.json({ sets: [{ companyId: "acme", operationId: "saved", status: "reviewed", candidates: [{ ...candidate, state: "accepted" }], rejections: [] }] });
  };
  await panelHarness(store, fetcher)(props);
  assert.deepEqual(calls, ["POST", "GET"]);
  const restored = await panelHarness(store, fetcher)(props);
  assert.deepEqual(calls, ["POST", "GET", "GET"], "reload retrieves the stored outcome despite autoStart remaining true in the conversation");
  assert.match(JSON.stringify(restored), /1 accepted event/);
});
