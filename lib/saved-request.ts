/**
 * The request-reference rules shared by every action that saves on the server and may lose its answer
 * (compose, capture, backfill, document capture). A browser-tab store keeps the reference chosen before the
 * request; the status read back from the server decides whether the next attempt repeats it.
 */

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;

/** Per-action storage under one prefix. Every call swallows storage errors: recovery is best-effort, the server answers either way. */
export function savedRequestStore(prefix: string, store: () => Store) {
  return {
    read: (key: string): string | null => { try { return store()?.getItem(`${prefix}${key}`) ?? null; } catch { return null; } },
    save: (key: string, id: string) => { try { store()?.setItem(`${prefix}${key}`, id); } catch { /* the saved outcome on the server still answers */ } },
    clear: (key: string) => { try { store()?.removeItem(`${prefix}${key}`); } catch { /* nothing to clear */ } },
  };
}

/**
 * Reuse the saved reference only when the server never saw it (status `not_started`, a lost request).
 * Anything the server did see, finished or failed, is a new attempt with a new reference.
 */
export function chooseRequestId(saved: string | null, savedStatus: string | null | undefined, make: () => string): string {
  return saved && savedStatus === "not_started" ? saved : make();
}

/** Seconds between status reads while a request runs. */
export const WATCH_POLL_MS = 5000;
