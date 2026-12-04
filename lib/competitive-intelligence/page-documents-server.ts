import { comparableUrl } from "./listing-crawl";
import { detectPageDocuments, documentFailure, withStoredState, type PageDocument } from "./page-documents";
import { saveFileFromUrl } from "./discovery/gated-downloads-wiring";
import { getCiRepository } from "./repository";
import { CiValidationError } from "./types";

export type DocumentCaptureOutcome = {
  status: "not_started" | "running" | "stale" | "failed" | "blocked" | "captured" | "already_captured";
  operationId: string | null; evidenceId: string | null; message: string;
  /** True when the file's text matched evidence already stored, so it was linked as a duplicate. */
  duplicate?: boolean;
};

const keyFor = (requestId: string, parentEvidenceId: string, url: string) => `document-capture:${requestId}:${parentEvidenceId}:${comparableUrl(url) ?? url}`;

async function pageOf(evidenceId: string) {
  const repository = getCiRepository();
  const evidence = await repository.getEvidence(evidenceId);
  if (!evidence) throw new CiValidationError("Evidence not found.", "EVIDENCE_NOT_FOUND", 404);
  const html = /html/i.test(evidence.mediaType) ? evidence.originalContent : null;
  const pageUrl = evidence.canonicalUrl ?? evidence.originalUrl;
  return { repository, evidence, documents: html && pageUrl ? detectPageDocuments(html, pageUrl) : [], pageUrl };
}

/** Documents a captured page links to, each marked available or already captured. Reads stored data only: it never fetches. */
export async function listPageDocuments(evidenceId: string) {
  const { repository, evidence, documents } = await pageOf(evidenceId);
  const stored = documents.length ? await repository.storedEvidenceIdsByUrl(evidence.companyId, documents.map((document) => document.url)) : new Map<string, string>();
  return { documents: withStoredState(documents, stored, evidenceId), archived: evidence.companyStatus === "archived" };
}

export async function documentCaptureResult(parentEvidenceId: string, url: string, requestId: string): Promise<DocumentCaptureOutcome> {
  const repository = getCiRepository();
  const operation = await repository.getOperationByCorrelationKey(keyFor(requestId, parentEvidenceId, url));
  if (!operation || operation.operationType !== "document_capture") {
    return { status: "not_started", operationId: null, evidenceId: null, message: "No saved capture was found for this request." };
  }
  const base = { operationId: operation.id, evidenceId: operation.evidenceId ?? null, message: operation.message };
  if (operation.state === "queued" || operation.state === "running") {
    const stale = Date.now() - Date.parse(operation.heartbeatAt ?? operation.createdAt) >= 15 * 60_000;
    return stale ? { ...base, status: "stale", message: "This capture stopped reporting progress. Nothing was saved; capture again to retry." } : { ...base, status: "running" };
  }
  if (operation.state === "succeeded") return { ...base, status: "captured", duplicate: operation.stage === "duplicate" };
  return { ...base, status: operation.state === "blocked" ? "blocked" : "failed" };
}

/**
 * Capture one document that a stored page links to. Only a link detected on that page can be captured
 * (never an arbitrary address), only a direct PDF link (a landing page may be behind a form), and a
 * document already stored points at its evidence instead of being fetched again. The result keeps its
 * parent page and the link text as provenance. A replayed request reads the saved outcome.
 */
export async function captureLinkedDocument(input: { parentEvidenceId: string; url: string; requestId: string }): Promise<DocumentCaptureOutcome> {
  const { repository, evidence, documents } = await pageOf(input.parentEvidenceId);
  if (evidence.companyStatus === "archived") throw new CiValidationError("Archived-company evidence is read-only.", "ARCHIVED_READ_ONLY", 409);
  const wanted = comparableUrl(input.url);
  const document: PageDocument | undefined = documents.find((candidate) => comparableUrl(candidate.url) === wanted);
  if (!document) throw new CiValidationError("That link was not found on this page.", "DOCUMENT_NOT_ON_PAGE", 400);
  if (document.kind !== "file") {
    throw new CiValidationError("This link leads to a page, which may ask for a sign-up form. Open it, and if it offers the file, download it and add it in Files.", "DOCUMENT_IS_LANDING_PAGE", 409);
  }
  const stored = await repository.storedEvidenceIdsByUrl(evidence.companyId, [document.url]);
  const existing = withStoredState([document], stored, input.parentEvidenceId)[0];
  if (existing.state === "captured") {
    return { status: "already_captured", operationId: null, evidenceId: existing.evidenceId, message: "This document is already captured." };
  }
  const operationId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const operation = await repository.createOperation({
    id: operationId, operationType: "document_capture", parentOperationId: null, correlationKey: keyFor(input.requestId, input.parentEvidenceId, input.url),
    retryOfId: null, companyId: evidence.companyId, sourceId: null, evidenceId: input.parentEvidenceId, scanId: null, analysisId: null, proposalId: null, briefId: null,
    state: "running", stage: "document_capture", completedUnits: 0, totalUnits: 1, message: `Capturing “${document.title}”.`, safeErrorCode: null, retryable: false,
    attemptCount: 1, initiator: "user", createdAt, startedAt: createdAt, heartbeatAt: createdAt, completedAt: null,
    resultRoute: `/competitive-intelligence/evidence/${input.parentEvidenceId}`, resolvedByOperationId: null,
  });
  // The unique correlation key makes a replayed or simultaneous request share one capture.
  if (operation.id !== operationId) return documentCaptureResult(input.parentEvidenceId, input.url, input.requestId);
  try {
    const saved = await saveFileFromUrl({
      companyId: evidence.companyId, url: document.url, title: document.title, assetType: document.assetType,
      provenance: { parentEvidenceId: input.parentEvidenceId, foundOn: evidence.canonicalUrl ?? evidence.originalUrl ?? "", linkText: document.linkText },
    });
    const completedAt = new Date().toISOString();
    const duplicate = Boolean(saved.duplicateOfId);
    const message = duplicate ? `“${document.title}” was saved, and its text matches evidence already stored, so it is linked as a duplicate.` : `“${document.title}” was captured as evidence.`;
    // The evidence is already saved: a failure to record the outcome must not turn a success into a reported failure.
    await repository.updateOperation(operationId, {
      state: "succeeded", stage: duplicate ? "duplicate" : "captured", completedUnits: 1, message, completedAt, heartbeatAt: completedAt,
      evidenceId: saved.evidenceId, resultRoute: `/competitive-intelligence/evidence/${saved.evidenceId}`,
    }).catch(() => undefined);
    return { status: "captured", operationId, evidenceId: saved.evidenceId, message, duplicate };
  } catch (error) {
    const failure = documentFailure(error);
    const completedAt = new Date().toISOString();
    await repository.updateOperation(operationId, {
      state: failure.blocked ? "blocked" : "failed", stage: "failed", message: failure.message, safeErrorCode: failure.code, retryable: !failure.blocked, completedAt, heartbeatAt: completedAt,
    }).catch(() => undefined);
    return { status: failure.blocked ? "blocked" : "failed", operationId, evidenceId: null, message: failure.message };
  }
}
