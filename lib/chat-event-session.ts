import type { Statement } from "./statements";
import type { CiEvent } from "./competitive-intelligence/events";
import { browserSessionStore } from "./ask-session";

export type TimelineInput = { statements: Statement[]; question: string; scope?: string; marketContext: boolean; autoStart?: boolean };
export type ChatEventResult = {
  companyId: string; operationId: string;
  status: "proposed" | "none" | "unresolved" | "running" | "not_started" | "reviewed";
  candidates: CiEvent[]; reason?: string;
  rejections: { code: string; message: string; index: number; existingEventId?: string }[];
};
export type CandidateAttempts = Record<string, string[]>;
type Store = Pick<Storage, "getItem" | "setItem">;

/** Only opaque request IDs are cached; decisions are always read from the workspace database. */
export function candidateSessionKey(sessionKey: string | undefined, input: TimelineInput): string | undefined {
  return sessionKey ? `${sessionKey}:events:${JSON.stringify([input.question, input.scope, input.marketContext, input.statements.map((statement) => statement.id)])}` : undefined;
}
export function loadCandidateAttempts(key: string | undefined, store: Store | null = browserSessionStore()): CandidateAttempts {
  try {
    const value: unknown = key && store ? JSON.parse(store.getItem(key) ?? "null") : null;
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).flatMap(([companyId, saved]) => {
      const ids = (Array.isArray(saved) ? saved : [saved]).filter((id): id is string => typeof id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id));
      return companyId.length <= 100 && ids.length ? [[companyId, [...new Set(ids)]]] : [];
    }));
  } catch { return {}; }
}
export function saveCandidateAttempts(key: string | undefined, attempts: CandidateAttempts, store: Store | null = browserSessionStore()): boolean {
  try {
    if (!key || !store) return false;
    store.setItem(key, JSON.stringify(attempts));
    return true;
  } catch { return false; }
}
export function candidateResultSummary(sets: ChatEventResult[]): string {
  const events = sets.flatMap((set) => set.candidates);
  const count = (state: CiEvent["state"]) => events.filter((event) => event.state === state).length;
  const labels: [number, string, string][] = [
    [count("proposed"), "candidate awaiting review", "candidates awaiting review"],
    [count("accepted"), "accepted event", "accepted events"],
    [count("rejected"), "rejected candidate", "rejected candidates"],
    [sets.filter((set) => set.status === "none").length, "organisation with no new candidates", "organisations with no new candidates"],
    [sets.filter((set) => set.status === "running").length, "organisation running", "organisations running"],
    [sets.filter((set) => set.status === "unresolved" || set.status === "not_started").length, "unfinished organisation", "unfinished organisations"],
  ];
  return labels.filter(([total]) => total > 0).map(([total, one, many]) => `${total} ${total === 1 ? one : many}`).join(" · ") || "No saved candidates yet.";
}

/** A retry must not hide candidates that an earlier interrupted attempt already saved. */
export function mergeCandidateResults(current: ChatEventResult[] | null, received: ChatEventResult[]): ChatEventResult[] {
  const results = new Map((current ?? []).map((set) => [set.companyId, set]));
  for (const next of received) {
    const previous = results.get(next.companyId);
    // Each response is authoritative for its operation, including removals and multi-step corrections.
    const retained = (previous?.candidates ?? []).filter((event) => event.operationId !== next.operationId);
    const events = [...new Map([...retained, ...next.candidates].map((event) => [event.id, event])).values()];
    const superseded = new Set(events.map((event) => event.supersedesId).filter(Boolean));
    results.set(next.companyId, { ...next, candidates: events.filter((event) => !superseded.has(event.id) && !event.supersededById) });
  }
  return [...results.values()];
}
