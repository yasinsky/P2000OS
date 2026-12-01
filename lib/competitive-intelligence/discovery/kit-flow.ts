import { CiValidationError } from "../types";
import type { TagArrival } from "../../email-intake/capture-tags";
import { classifyArrival, domainOf, pickConfirmationLink, pickDownloadLink, type KitLink } from "./kit";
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
export function matchAsset(chosen: readonly ChosenAsset[], hints: { senderDomain: string | null; fileUrl: string | null; title?: string | null }): number {
  const waiting = chosen.map((asset, index) => ({ asset, index })).filter(({ asset }) => asset.status === "needs_manual");
  const hostOf = (url: string | null) => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : null; } catch { return null; } };
  const sameSite = (a: string | null, b: string | null) => Boolean(a && b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)));
  const byDomain = waiting.find(({ asset }) => sameSite(hostOf(asset.landingUrl ?? asset.url), hints.senderDomain) || sameSite(hostOf(asset.landingUrl ?? asset.url), hostOf(hints.fileUrl)));
  if (byDomain) return byDomain.index;
  // A file with no sender to go by: the asset whose title shares the most words with the file's title.
  const words = (value: string) => new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 3));
  const wanted = words(hints.title ?? "");
  const scored = waiting.map(({ asset, index }) => ({ index, overlap: [...words(asset.title)].filter((word) => wanted.has(word)).length })).sort((a, b) => b.overlap - a.overlap);
  return scored[0] && scored[0].overlap >= 2 ? scored[0].index : (waiting[0]?.index ?? -1);
}

export interface MailItem {
  /** Stable identity of this mail, so handling it twice does nothing: an ingestion id, or a hash of a dropped file. */
  key: string;
  subject: string | null;
  senderEmail: string | null;
  bodyText: string | null;
  links: readonly KitLink[];
  /** The evidence the email itself was saved as. */
  emailEvidenceId: string;
}

type HandleDeps = Pick<KitDeps, "repository" | "saveFile" | "now"> & { tags?: Pick<KitTags, "revoke"> };

/** Closes the workstream when every chosen file is saved, and closes its address. */
async function finishIfComplete(deps: HandleDeps, workstream: DiscoveryWorkstream): Promise<DiscoveryWorkstream> {
  const chosen = chosenOf(workstream);
  if (workstream.state !== "awaiting_file" || chosen.length === 0 || !chosen.every((asset) => asset.status === "saved")) return workstream;
  const done = await deps.repository.transition(workstream.id, "complete", { now: deps.now(), detail: { saved: chosen.length } });
  await deps.tags?.revoke(done.id).catch(() => undefined);
  return done;
}

/**
 * What one saved email means: it moves the workstream to waiting for the file, and then it is a download
 * (follow the link, save the file), a confirmation (surface the link for the person to click) or neither.
 * Shared by the capture address and by an email dropped in by hand.
 */
export async function processMail(deps: HandleDeps, workstream: DiscoveryWorkstream, mail: MailItem): Promise<{ outcome: Omit<ArrivalReport, "ingestionId" | "emailId" | "subject" | "receivedAt">; workstream: DiscoveryWorkstream }> {
  await deps.repository.linkEvidence(workstream.id, mail.emailEvidenceId, "email", deps.now());
  if (workstream.state === "awaiting_manual") workstream = await deps.repository.transition(workstream.id, "mail_arrived", { now: deps.now(), detail: { key: mail.key } });

  const kind = classifyArrival({ subject: mail.subject, bodyText: mail.bodyText, links: mail.links });
  if (kind === "confirmation") {
    const link = pickConfirmationLink(mail.links);
    workstream = await deps.repository.annotate(workstream.id, { kind: "mail_processed", now: deps.now(), detail: { ingestionId: mail.key, kind } });
    return { outcome: { outcome: "needs_click", evidenceId: mail.emailEvidenceId, ...(link ? { confirmationLink: link } : {}) }, workstream };
  }
  if (kind === "other") {
    workstream = await deps.repository.annotate(workstream.id, { kind: "mail_processed", now: deps.now(), detail: { ingestionId: mail.key, kind } });
    return { outcome: { outcome: "kept", evidenceId: mail.emailEvidenceId }, workstream };
  }

  const link = pickDownloadLink(mail.links)!;
  const chosen = chosenOf(workstream);
  const index = matchAsset(chosen, { senderDomain: domainOf(mail.senderEmail), fileUrl: link.url });
  const asset = index >= 0 ? chosen[index]! : null;
  try {
    const saved = await deps.saveFile({ companyId: workstream.companyId, url: link.url, title: asset?.title ?? mail.subject ?? "Downloaded file", assetType: asset?.assetType ?? "other" });
    await deps.repository.linkEvidence(workstream.id, saved.evidenceId, "file", deps.now());
    const next = asset ? chosen.map((item, at) => (at === index ? { ...item, status: "saved" as const, evidenceId: saved.evidenceId, failure: undefined } : item)) : chosen;
    workstream = await deps.repository.annotate(workstream.id, { kind: "mail_processed", now: deps.now(), chosen: next, detail: { ingestionId: mail.key, kind, evidenceId: saved.evidenceId } });
    return { outcome: { outcome: "saved", evidenceId: saved.evidenceId }, workstream: await finishIfComplete(deps, workstream) };
  } catch (error) {
    const failure = error instanceof Error ? error.message.slice(0, 200) : "The file could not be saved.";
    if (asset) {
      const next = chosen.map((item, at) => (at === index ? { ...item, failure } : item));
      workstream = await deps.repository.annotate(workstream.id, { kind: "file_failed", now: deps.now(), chosen: next, detail: { ingestionId: mail.key, failure } });
    }
    return { outcome: { outcome: "file_failed", failure, evidenceId: mail.emailEvidenceId }, workstream };
  }
}

/**
 * A downloaded file that is already saved as evidence (dropped in, or confirmed in Slack): it fills the asset it
 * belongs to, or the first one waiting. Returns null when nothing was waiting for a file.
 */
export async function processFile(deps: HandleDeps, workstream: DiscoveryWorkstream, file: { key: string; title: string; evidenceId: string; senderDomain: string | null }): Promise<{ matched: ChosenAsset | null; workstream: DiscoveryWorkstream }> {
  const chosen = chosenOf(workstream);
  const index = matchAsset(chosen, { senderDomain: file.senderDomain, fileUrl: null, title: file.title });
  if (index < 0) return { matched: null, workstream };
  await deps.repository.linkEvidence(workstream.id, file.evidenceId, "file", deps.now());
  if (workstream.state === "awaiting_manual") workstream = await deps.repository.transition(workstream.id, "mail_arrived", { now: deps.now(), detail: { key: file.key } });
  const next = chosen.map((item, at) => (at === index ? { ...item, status: "saved" as const, evidenceId: file.evidenceId, failure: undefined } : item));
  workstream = await deps.repository.annotate(workstream.id, { kind: "file_added", now: deps.now(), chosen: next, detail: { key: file.key, evidenceId: file.evidenceId } });
  return { matched: next[index]!, workstream: await finishIfComplete(deps, workstream) };
}

/** Whether this key was already handled for the workstream (an email or file dropped twice, a mail synced twice). */
export async function wasHandled(repository: D1DiscoveryRepository, workstreamId: string, key: string): Promise<boolean> {
  return (await repository.events(workstreamId)).some((event) => (event.kind === "mail_processed" || event.kind === "file_added") && (event.detail.ingestionId === key || event.detail.key === key));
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

    let emailEvidenceId: string;
    try {
      emailEvidenceId = (await deps.importEmail({ emailId: arrival.emailId, companyId: workstream.companyId })).evidenceId;
    } catch (error) {
      reports.push({ ...base, outcome: "failed", failure: error instanceof Error ? error.message.slice(0, 200) : "The email could not be saved." });
      continue;
    }
    const result = await processMail(deps, workstream, { key: arrival.ingestionId, subject: arrival.subject, senderEmail: arrival.senderEmail, bodyText: arrival.bodyText, links: arrival.links, emailEvidenceId });
    workstream = result.workstream;
    reports.push({ ...base, ...result.outcome });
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
