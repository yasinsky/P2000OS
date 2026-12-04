/**
 * Client helper for actions that save on the server and report back (UX-02). A response that never
 * arrives is not a failure: the server may have saved the change. A 409 means the state already moved
 * on (a repeat, or a decision made elsewhere). Both say so plainly and ask the caller to refresh the
 * page so it shows what was saved, instead of showing "Failed to fetch" or a bare error.
 */

export const LOST_RESPONSE_MESSAGE = "The response was lost, so the outcome is not known. The page was refreshed to show what was saved; check it before trying again.";

export class LostResponseError extends Error {
  constructor() { super(LOST_RESPONSE_MESSAGE); this.name = "LostResponseError"; }
}
export class ConflictError extends Error {
  constructor(message: string) { super(`${message} The page was refreshed to show the current state.`); this.name = "ConflictError"; }
}

/** True when the page should be refreshed to show what the server holds. */
export const needsRefresh = (error: unknown) => error instanceof LostResponseError || error instanceof ConflictError;

export type JsonResult<T> = { ok: boolean; status: number; data: T };

/** fetch plus JSON. A request that never completes becomes a LostResponseError; an HTTP error is returned for `ensureOk`. */
export async function requestJson<T = Record<string, unknown>>(input: string, init?: RequestInit): Promise<JsonResult<T & { error?: string; code?: string }>> {
  let response: Response;
  try { response = await fetch(input, init); } catch { throw new LostResponseError(); }
  let data: unknown = {};
  let readable = true;
  try { data = await response.json(); } catch { readable = false; }
  // A success whose body cannot be read is a lost answer, not an empty one.
  if (response.ok && (!readable || data === null || typeof data !== "object")) throw new LostResponseError();
  return { ok: response.ok, status: response.status, data: (data ?? {}) as T & { error?: string; code?: string } };
}

/** Returns the data of a successful result; throws the right error for a conflict or any other failure. */
export function ensureOk<T extends { error?: string; code?: string }>(result: JsonResult<T>, fallback: string): T {
  if (result.ok) return result.data;
  const message = typeof result.data.error === "string" && result.data.error ? result.data.error : fallback;
  if (result.status === 409) throw new ConflictError(message);
  throw Object.assign(new Error(message), { code: result.data.code });
}

/** The words to show for a caught error. */
export const failureMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
