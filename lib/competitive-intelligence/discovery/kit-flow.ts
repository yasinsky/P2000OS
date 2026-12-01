import { CiValidationError } from "../types";
import type { TagArrival } from "../../email-intake/capture-tags";
import { classifyArrival, domainOf, pickConfirmationLink, pickDownloadLink } from "./kit";
import type { ChosenAsset } from "./gated-downloads-flow";
import type { D1DiscoveryRepository, DiscoveryWorkstream } from "./repository";

/**
 * Sign-up kit, email-intake path. The workspace admin gets a tagged capture address for one workstream, signs up
 * on the vendor's page with it, and the mail that arrives is read here: the email is saved as evidence, the download
 * link is followed, the file is saved and linked, and the workstream moves on. Everything outside this module
 * (Supabase, the file fetch, the evidence writes) is injected.
 */

export interface KitTags {
  /** Creates the workstream's tag after checking the person has a capture address. */
  start(workstreamId: string, expectedSenderDomains: string[]): Promise<{ tagId: string; address: string; expiresAt: string }>;
  /** The workstream's current tag with its address; null when none was ever made. */
  status(workstreamId: string): Promise<{ tagId: string; address: string; expiresAt: string; state: "active" | "revoked" | "expired" } | null>;
  arrivals(tagId: string): Promise<TagArrival[]>;
  revoke(workstreamId: string): Promise<void>;
}

export interface KitDeps {
  repository: D1DiscoveryRepository;
  tags: KitTags;
  /** Saves a captured email as evidence for the company. Idempotent for the same email. */
  importEmail: (input: { emailId: string; companyId: string }) => Promise<{ evidenceId: string }>;
  /** Fetches the file and saves it as evidence. Throws a safe message when it cannot. */
  saveFile: (input: { companyId: string; url: string; title: string; assetType: ChosenAsset["assetType"] }) => Promise<{ evidenceId: string }>;
  now: () => string;
}

export interface KitStart { address: string; expiresAt: string }

export async function startKit(deps: KitDeps, workstreamId: string): Promise<KitStart> {
  const workstream = await deps.repository.get(workstreamId);
  if (!workstream || workstream.lane !== "gated_downloads") throw new CiValidationError("This downloads workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
  if (workstream.state !== "awaiting_manual" && workstream.state !== "awaiting_file") {
    throw new CiValidationError("The sign-up kit is available once downloads are chosen.", "TRANSITION_NOT_ALLOWED", 409);
  }
  const tag = await deps.tags.start(workstream.id, workstream.expectedSenderDomains);
  await deps.repository.annotate(workstream.id, { kind: "kit_started", now: deps.now(), intakeTagId: tag.tagId, expiresAt: tag.expiresAt, detail: { channel: "capture_address" } });
  return { address: tag.address, expiresAt: tag.expiresAt };
}

export type ArrivalOutcome = "new" | "saved" | "needs_click" | "file_failed" | "kept" | "reading" | "failed";

export interface ArrivalReport {
  ingestionId: string;
  emailId: string | null;
  subject: string | null;
  receivedAt: string;
  outcome: ArrivalOutcome;
  /** The double opt-in link the person must click themselves. */
  confirmationLink?: { url: string; label: string | null };
  failure?: string;
  evidenceId?: string;
}

export interface KitReport {
  workstream: DiscoveryWorkstream;
  address: string | null;
  tagState: "active" | "revoked" | "expired" | "none";
  expiresAt: string | null;
  arrivals: ArrivalReport[];
}

const chosenOf = (workstream: DiscoveryWorkstream) => workstream.chosen as ChosenAsset[];

/** Which asset the file belongs to: the one on the sender's domain, else the first still waiting. */
export function matchAsset(chosen: readonly ChosenAsset[], hints: { senderDomain: string | null; fileUrl: string | null }): number {
  const waiting = chosen.map((asset, index) => ({ asset, index })).filter(({ asset }) => asset.status === "needs_manual");
  const hostOf = (url: string | null) => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : null; } catch { return null; } };
  const sameSite = (a: string | null, b: string | null) => Boolean(a && b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)));
  const byDomain = waiting.find(({ asset }) => sameSite(hostOf(asset.landingUrl ?? asset.url), hints.senderDomain) || sameSite(hostOf(asset.landingUrl ?? asset.url), hostOf(hints.fileUrl)));
  return (byDomain ?? waiting[0])?.index ?? -1;
}

/**
 * Reads the mail that arrived at the workstream's tag. Each email is handled once (the event log remembers);
 * a file that could not be fetched is retried on the next sync, because the person can run it again.
 */
export async function syncKit(deps: KitDeps, workstreamId: string): Promise<KitReport> {
  let workstream = await deps.repository.get(workstreamId);
  if (!workstream || workstream.lane !== "gated_downloads") throw new CiValidationError("This downloads workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
  const tag = await deps.tags.status(workstream.id);
  if (!tag) return { workstream, address: null, tagState: "none", expiresAt: null, arrivals: [] };

  const handled = new Set((await deps.repository.events(workstream.id)).filter((event) => event.kind === "mail_processed").map((event) => String(event.detail.ingestionId)));
  const arrivals = await deps.tags.arrivals(tag.tagId);
  const reports: ArrivalReport[] = [];

  for (const arrival of [...arrivals].reverse()) {
    const base = { ingestionId: arrival.ingestionId, emailId: arrival.emailId, subject: arrival.subject, receivedAt: arrival.receivedAt };
    if (arrival.status === "processing") { reports.push({ ...base, outcome: "reading" }); continue; }
    if (arrival.status === "failed" || !arrival.emailId) { reports.push({ ...base, outcome: "failed", failure: "The email could not be read." }); continue; }
    if (handled.has(arrival.ingestionId)) { reports.push({ ...base, outcome: "kept" }); continue; }

    let emailEvidence: string;
    try {
      emailEvidence = (await deps.importEmail({ emailId: arrival.emailId, companyId: workstream.companyId })).evidenceId;
    } catch (error) {
      reports.push({ ...base, outcome: "failed", failure: error instanceof Error ? error.message.slice(0, 200) : "The email could not be saved." });
      continue;
    }
    await deps.repository.linkEvidence(workstream.id, emailEvidence, "email", deps.now());
    if (workstream.state === "awaiting_manual") workstream = await deps.repository.transition(workstream.id, "mail_arrived", { now: deps.now(), detail: { ingestionId: arrival.ingestionId } });

    const kind = classifyArrival({ subject: arrival.subject, bodyText: arrival.bodyText, links: arrival.links });
    if (kind === "confirmation") {
      const link = pickConfirmationLink(arrival.links);
      await deps.repository.annotate(workstream.id, { kind: "mail_processed", now: deps.now(), detail: { ingestionId: arrival.ingestionId, kind } });
      reports.push({ ...base, outcome: "needs_click", evidenceId: emailEvidence, ...(link ? { confirmationLink: link } : {}) });
      continue;
    }
    if (kind === "other") {
      await deps.repository.annotate(workstream.id, { kind: "mail_processed", now: deps.now(), detail: { ingestionId: arrival.ingestionId, kind } });
      reports.push({ ...base, outcome: "kept", evidenceId: emailEvidence });
      continue;
    }

    const link = pickDownloadLink(arrival.links)!;
    const chosen = chosenOf(workstream);
    const index = matchAsset(chosen, { senderDomain: domainOf(arrival.senderEmail), fileUrl: link.url });
    const asset = index >= 0 ? chosen[index]! : null;
    try {
      const saved = await deps.saveFile({ companyId: workstream.companyId, url: link.url, title: asset?.title ?? arrival.subject ?? "Downloaded file", assetType: asset?.assetType ?? "other" });
      await deps.repository.linkEvidence(workstream.id, saved.evidenceId, "file", deps.now());
      const next = asset ? chosen.map((item, at) => (at === index ? { ...item, status: "saved" as const, evidenceId: saved.evidenceId, failure: undefined } : item)) : chosen;
      workstream = await deps.repository.annotate(workstream.id, { kind: "mail_processed", now: deps.now(), chosen: next, detail: { ingestionId: arrival.ingestionId, kind, evidenceId: saved.evidenceId } });
      reports.push({ ...base, outcome: "saved", evidenceId: saved.evidenceId });
    } catch (error) {
      const failure = error instanceof Error ? error.message.slice(0, 200) : "The file could not be saved.";
      if (asset) {
        const next = chosen.map((item, at) => (at === index ? { ...item, failure } : item));
        workstream = await deps.repository.annotate(workstream.id, { kind: "file_failed", now: deps.now(), chosen: next, detail: { ingestionId: arrival.ingestionId, failure } });
      }
      reports.push({ ...base, outcome: "file_failed", failure, evidenceId: emailEvidence });
    }
  }

  const chosen = chosenOf(workstream);
  if ((workstream.state === "awaiting_file") && chosen.length > 0 && chosen.every((asset) => asset.status === "saved")) {
    workstream = await deps.repository.transition(workstream.id, "complete", { now: deps.now(), detail: { saved: chosen.length } });
    await deps.tags.revoke(workstream.id).catch(() => undefined);
  }
  return { workstream, address: tag.address, tagState: tag.state, expiresAt: tag.expiresAt, arrivals: reports.reverse() };
}

/**
 * Read-only view for opening the page: the address and what has arrived, without fetching or saving anything.
 * Mail that has not been handled yet shows as `new`; running the sync handles it.
 */
export async function peekKit(deps: Pick<KitDeps, "repository" | "tags">, workstreamId: string): Promise<KitReport> {
  const workstream = await deps.repository.get(workstreamId);
  if (!workstream || workstream.lane !== "gated_downloads") throw new CiValidationError("This downloads workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
  const tag = await deps.tags.status(workstream.id);
  if (!tag) return { workstream, address: null, tagState: "none", expiresAt: null, arrivals: [] };
  const handled = new Set((await deps.repository.events(workstream.id)).filter((event) => event.kind === "mail_processed").map((event) => String(event.detail.ingestionId)));
  const arrivals = await deps.tags.arrivals(tag.tagId);
  return {
    workstream, address: tag.address, tagState: tag.state, expiresAt: tag.expiresAt,
    arrivals: arrivals.map((arrival) => ({
      ingestionId: arrival.ingestionId, emailId: arrival.emailId, subject: arrival.subject, receivedAt: arrival.receivedAt,
      outcome: arrival.status === "processing" ? "reading" : arrival.status === "failed" ? "failed" : handled.has(arrival.ingestionId) ? "kept" : "new",
    })),
  };
}

/** Closes the address when the person leaves the workstream out or it finishes. Never throws. */
export async function releaseKit(deps: Pick<KitDeps, "tags">, workstreamId: string): Promise<void> {
  await deps.tags.revoke(workstreamId).catch(() => undefined);
}
