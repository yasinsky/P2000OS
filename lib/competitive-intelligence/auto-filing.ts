import { readMonthlyCap } from "../monthly-cap";
import type { CiEvent } from "./events";
import type { StoredSignalCandidate } from "./signal-extraction";

/**
 * AI files, the person corrects. The daily job extracts from companies with new evidence
 * and files confident results as accepted but unreviewed (`reviewed_at` stays empty, shown
 * as "AI, unreviewed"). Less confident results stay proposed: they are the review queue.
 * Nothing runs without a monthly spend cap.
 */

export const AUTO_FILE_MIN_CONFIDENCE = 70;
export const AUTO_FILE_COMPANIES_PER_RUN = 3;
export const AUTO_FILED_LABEL = "AI, unreviewed";

export function isAutoFiled(item: { state: string; reviewedAt: string | null; origin?: string }) {
  return item.state === "accepted" && item.reviewedAt === null && item.origin !== "manual";
}

/** One review status for display, so "accepted" and "AI, unreviewed" never appear side by side. */
export function reviewStatus(item: { state: string; reviewedAt: string | null; origin?: string }): { label: string; tone: "success" | "warning" | "neutral"; hint?: string } {
  // The same four words everywhere, each saying whether the item is on the Timeline now.
  if (isAutoFiled(item)) return { label: AUTO_FILED_LABEL, tone: "warning", hint: "On the Timeline now. Confirm it or reject it." };
  if (item.state === "accepted") return { label: item.origin === "manual" ? "Accepted (entered by hand)" : "Accepted and reviewed", tone: "success", hint: "On the Timeline." };
  if (item.state === "proposed") return { label: "Proposed", tone: "warning", hint: "Not on the Timeline until you accept it." };
  if (item.state === "rejected") return { label: "Rejected", tone: "neutral", hint: "Not on the Timeline. The decision is kept in history." };
  return { label: item.state, tone: "neutral" };
}

export function shouldFileSignal(candidate: Pick<StoredSignalCandidate, "confidence" | "matchesSignalId">) {
  return candidate.confidence >= AUTO_FILE_MIN_CONFIDENCE && !candidate.matchesSignalId;
}

export function shouldFileEvent(event: Pick<CiEvent, "confidence">) {
  return (event.confidence ?? 0) >= AUTO_FILE_MIN_CONFIDENCE;
}

export interface AutoFilingDependencies {
  db: D1Database;
  /** Companies whose evidence is newer than their last extraction, oldest wait first. */
  listCompaniesWithNewEvidence(limit: number): Promise<string[]>;
  extractSignals(companyId: string): Promise<{ operationId: string; status: string; correctionsUsed?: number }>;
  listProposedSignals(companyId: string, operationId: string): Promise<StoredSignalCandidate[]>;
  fileSignal(id: string): Promise<boolean>;
  markSignalProcessed(evidenceIds: string[], signalId: string): Promise<unknown>;
  countProposedSignals(operationId: string): Promise<number>;
  completeOperation(operationId: string, message: string): Promise<unknown>;
  extractEvents(companyId: string): Promise<{ operationId: string; status: string }>;
  listProposedEvents(companyId: string, operationId: string): Promise<CiEvent[]>;
  fileEvent(id: string): Promise<boolean>;
}

export type AutoFilingResult =
  | { status: "skipped"; reason: "no_cap" | "cap_reached" }
  | { status: "completed"; companies: number; signalsFiled: number; eventsFiled: number; flagged: number; failed: number };

export async function fileNewEvidence(deps: AutoFilingDependencies, now = new Date()): Promise<AutoFilingResult> {
  const cap = await readMonthlyCap(deps.db, now);
  if (cap.capUsd == null) return { status: "skipped", reason: "no_cap" };
  if (cap.exceeded) return { status: "skipped", reason: "cap_reached" };
  const companies = await deps.listCompaniesWithNewEvidence(AUTO_FILE_COMPANIES_PER_RUN);
  let signalsFiled = 0;
  let eventsFiled = 0;
  let flagged = 0;
  let failed = 0;
  // Signals and events fail independently, and one company never stops the next.
  for (const companyId of companies) {
    try {
      const signals = await deps.extractSignals(companyId);
      for (const candidate of await deps.listProposedSignals(companyId, signals.operationId)) {
        if (!shouldFileSignal(candidate)) { flagged += 1; continue; }
        if (!await deps.fileSignal(candidate.id)) continue;
        await deps.markSignalProcessed(candidate.evidence.map((ref) => ref.evidenceId), candidate.id);
        signalsFiled += 1;
      }
      if (signals.status !== "unresolved" && await deps.countProposedSignals(signals.operationId) === 0) {
        await deps.completeOperation(signals.operationId, `Signals filed automatically, using ${signals.correctionsUsed ?? 0} past corrections.`);
      }
    } catch { failed += 1; }
    try {
      const events = await deps.extractEvents(companyId);
      for (const event of await deps.listProposedEvents(companyId, events.operationId)) {
        if (!shouldFileEvent(event)) { flagged += 1; continue; }
        if (await deps.fileEvent(event.id)) eventsFiled += 1;
      }
      // Like signals: once nothing is left to review, the set is done. Otherwise it stays "awaiting review" with an empty queue.
      if (events.status !== "unresolved" && (await deps.listProposedEvents(companyId, events.operationId)).length === 0) {
        await deps.completeOperation(events.operationId, "Events filed automatically; nothing left to review.");
      }
    } catch { failed += 1; }
  }
  return { status: "completed", companies: companies.length, signalsFiled, eventsFiled, flagged, failed };
}
