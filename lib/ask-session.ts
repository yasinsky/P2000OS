import type { TimelineInput } from "./chat-event-session";

/**
 * Ask keeps the current conversation for this browser tab only (sessionStorage), so a reload or a
 * trip to an evidence page and back resumes it. Nothing is sent to a server. The key carries the
 * workspace id, so another workspace never reads this conversation, and the tab ending clears it.
 */
const MAX_BYTES = 400_000;
const MAX_MESSAGES = 30;

export interface AskSnapshot<M> {
  messages: M[];
  input: string;
  readingIds: string[] | null;
  timelineInput?: TimelineInput | null;
}

export function askSessionKey(workspaceId: string, scope: string | undefined, evidence: string | undefined) {
  return `ask:v1:${workspaceId}:${scope ?? "all"}:${evidence ?? ""}`;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function saveAskSession<M>(store: Store | null, key: string, snapshot: AskSnapshot<M>, isIntroOnly: boolean) {
  if (!store) return;
  try {
    if (isIntroOnly && !snapshot.input && !snapshot.timelineInput) { store.removeItem(key); return; }
    const trimmed = { ...snapshot, messages: snapshot.messages.slice(-MAX_MESSAGES) };
    const json = JSON.stringify(trimmed);
    if (json.length > MAX_BYTES) return;
    store.setItem(key, json);
  } catch { /* storage unavailable or full: the page works without it */ }
}

export function loadAskSession<M>(store: Store | null, key: string): AskSnapshot<M> | null {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<AskSnapshot<M>>;
    if (!Array.isArray(value.messages) || !value.messages.length) return null;
    return {
      ...(value.timelineInput && typeof value.timelineInput.question === "string" && Array.isArray(value.timelineInput.statements) ? { timelineInput: value.timelineInput } : {}),
      messages: value.messages,
      input: typeof value.input === "string" ? value.input : "",
      readingIds: Array.isArray(value.readingIds) ? value.readingIds.filter((id): id is string => typeof id === "string") : null,
    };
  } catch { return null; }
}

export function browserSessionStore(): Store | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
}
