import { parsePageStructure } from "./page-structure";
import type { D1PageStructureRepository } from "./page-structure-repository";

/**
 * Runs the structure parser next to evidence ingestion and stores the result. It observes only:
 * no caller reads the output, and any failure (parse, missing table, D1 error) is swallowed so
 * evidence capture is never affected. `PAGE_STRUCTURE_SHADOW=off` is the kill switch.
 */

// Parsing runs inside the ingestion request, so very large pages are cut well below the capture limit.
export const SHADOW_MAX_HTML_CHARS = 800_000;

export interface ShadowEvidence {
  id: string;
  companyId: string;
  canonicalUrl: string | null;
  originalUrl: string | null;
  mediaType: string;
  originalContent: string;
}

export function looksLikeHtml(evidence: Pick<ShadowEvidence, "mediaType" | "originalContent">) {
  if (/html|xhtml/i.test(evidence.mediaType)) return true;
  if (!/^text\/plain/i.test(evidence.mediaType)) return false;
  return /^\s*(<!doctype html|<html[\s>])/i.test(evidence.originalContent.slice(0, 200));
}

export function shadowEnabled(env: Record<string, string | undefined> | undefined = globalThis.process?.env) {
  return env?.PAGE_STRUCTURE_SHADOW?.trim().toLowerCase() !== "off";
}

export async function recordPageStructureShadow(
  store: Pick<D1PageStructureRepository, "chromeBlockIds" | "record">,
  evidence: ShadowEvidence,
  now: string,
  env?: Record<string, string | undefined>,
) {
  try {
    if (!shadowEnabled(env) || !looksLikeHtml(evidence)) return false;
    const url = evidence.canonicalUrl ?? evidence.originalUrl ?? undefined;
    const structure = parsePageStructure(evidence.originalContent.slice(0, SHADOW_MAX_HTML_CHARS), {
      url,
      boilerplateBlockIds: await store.chromeBlockIds(evidence.companyId),
    });
    if (structure.blocks.length === 0) return false;
    return await store.record({ evidenceId: evidence.id, companyId: evidence.companyId, canonicalUrl: evidence.canonicalUrl, structure, now });
  } catch {
    return false;
  }
}
