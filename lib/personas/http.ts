import { ZodError } from "zod";
import { PersonaError } from "./knowledge";

export function sameOriginOrThrow(request: Request) {
  const origin = request.headers.get("origin");
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    throw new PersonaError("Send changes from this workspace.", 403);
  }
}
export async function readPersonaRequest(request: Request) {
  sameOriginOrThrow(request);
  if (!request.headers.get("content-type")?.includes("application/json")) throw new PersonaError("Send a JSON request.", 415);
  const reader = request.body?.getReader();
  if (!reader) throw new PersonaError("Request body is required.");
  const decoder = new TextDecoder(); let body = ""; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 40_000) { await reader.cancel(); throw new PersonaError("Keep each update under 40 KB.", 413); }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally { reader.releaseLock(); }
  try { return JSON.parse(body) as unknown; } catch { throw new PersonaError("Invalid JSON request."); }
}
export function personaErrorResponse(error: unknown) {
  if (error instanceof ZodError) return Response.json({ error: error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  if (error instanceof PersonaError) return Response.json({ error: error.message }, { status: error.status });
  console.error({ event: "personas.request_failed", message: error instanceof Error ? error.message : "Unknown error" });
  return Response.json({ error: "Persona storage is unavailable. Your changes were not saved. Try again." }, { status: 503 });
}
