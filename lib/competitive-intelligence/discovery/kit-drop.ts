import { CiValidationError } from "../types";
import { domainOf, type KitLink } from "./kit";
import { processFile, processMail, wasHandled, type KitDeps } from "./kit-flow";

/**
 * Sign-up kit, own-email path. The person signed up with their own address, so nothing arrives by itself:
 * they drag the email in from their mail client (an .eml), or upload the file they downloaded. The email is
 * handled exactly like mail that arrived at the capture address; an uploaded file fills the asset it belongs to.
 * Any member can do this: it needs no capture address.
 */

export const DROP_KINDS = ["eml", "pdf", "pptx"] as const;
export type DropKind = (typeof DROP_KINDS)[number];

export function dropKindOf(name: string): DropKind | null {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return (DROP_KINDS as readonly string[]).includes(extension ?? "") ? (extension as DropKind) : null;
}

export async function contentKey(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `drop:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export interface SavedEmail { evidenceId: string; subject: string | null; senderEmail: string | null; bodyText: string | null; links: KitLink[] }
export interface SavedUpload { evidenceId: string; title: string; senderDomain: string | null }

export interface DropDeps extends Pick<KitDeps, "repository" | "saveFile" | "now"> {
  /** Saves the dropped email verbatim as evidence (original .eml, readable text, safe HTML) and reads its links. */
  saveEmail: (input: { companyId: string; name: string; bytes: ArrayBuffer }) => Promise<SavedEmail>;
  /** Saves an uploaded PDF or deck as evidence for the company. */
  saveUpload: (input: { companyId: string; name: string; bytes: ArrayBuffer; kind: "pdf" | "pptx" }) => Promise<SavedUpload>;
  /** Closes the workstream's capture address when the lane finishes. Optional: members have none. */
  closeAddress?: (workstreamId: string) => Promise<void>;
}

export type DropOutcome = "saved" | "needs_click" | "kept" | "file_failed" | "duplicate" | "no_match";

export interface DropReport {
  name: string;
  outcome: DropOutcome;
  /** One sentence for the person. */
  message: string;
  evidenceId?: string;
  confirmationLink?: { url: string; label: string | null };
  /** The workstream state after this drop, so the page can move on. */
  state: string;
}

export async function dropIntoWorkstream(deps: DropDeps, workstreamId: string, file: { name: string; bytes: ArrayBuffer }): Promise<DropReport> {
  let workstream = await deps.repository.get(workstreamId);
  if (!workstream || workstream.lane !== "gated_downloads") throw new CiValidationError("This downloads workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
  if (workstream.state !== "awaiting_manual" && workstream.state !== "awaiting_file") {
    throw new CiValidationError("This workstream is not waiting for a file.", "TRANSITION_NOT_ALLOWED", 409);
  }
  const kind = dropKindOf(file.name);
  if (!kind) {
    throw new CiValidationError(/\.msg$/i.test(file.name)
      ? "Outlook .msg files cannot be read. Save the email as .eml (File, Save As) and drop that."
      : "Drop the email you received (.eml) or the file you downloaded (.pdf or .pptx).", "UNSUPPORTED_DROP", 415);
  }
  const key = await contentKey(file.bytes);
  if (await wasHandled(deps.repository, workstream.id, key)) {
    return { name: file.name, outcome: "duplicate", message: "This was already added.", state: workstream.state };
  }
  const handle = { repository: deps.repository, saveFile: deps.saveFile, now: deps.now, tags: deps.closeAddress ? { revoke: deps.closeAddress } : undefined };

  if (kind === "eml") {
    const email = await deps.saveEmail({ companyId: workstream.companyId, name: file.name, bytes: file.bytes });
    const result = await processMail(handle, workstream, { key, subject: email.subject, senderEmail: email.senderEmail, bodyText: email.bodyText, links: email.links, emailEvidenceId: email.evidenceId });
    const state = result.workstream.state;
    switch (result.outcome.outcome) {
      case "saved": return { name: file.name, outcome: "saved", message: state === "done" ? "The email and its file are saved. Every chosen download is in." : "The email and its file are saved.", evidenceId: result.outcome.evidenceId, state };
      case "needs_click": return { name: file.name, outcome: "needs_click", message: "This is a confirmation email. Click its link, then drop the next email you receive.", evidenceId: result.outcome.evidenceId, confirmationLink: result.outcome.confirmationLink, state };
      case "file_failed": return { name: file.name, outcome: "file_failed", message: `The email is saved, but its download link failed: ${(result.outcome.failure ?? "the file could not be fetched").replace(/\.+$/, "")}. Upload the file yourself.`, evidenceId: result.outcome.evidenceId, state };
      default: return { name: file.name, outcome: "kept", message: "The email is saved. It has no download link, so nothing else was added.", evidenceId: result.outcome.evidenceId, state };
    }
  }

  const upload = await deps.saveUpload({ companyId: workstream.companyId, name: file.name, bytes: file.bytes, kind });
  const result = await processFile(handle, workstream, { key, title: upload.title, evidenceId: upload.evidenceId, senderDomain: upload.senderDomain });
  workstream = result.workstream;
  if (!result.matched) return { name: file.name, outcome: "no_match", message: "The file is saved, but no chosen download was still waiting for it.", evidenceId: upload.evidenceId, state: workstream.state };
  return { name: file.name, outcome: "saved", message: workstream.state === "done" ? "The file is saved. Every chosen download is in." : `The file is saved for “${result.matched.title}”.`, evidenceId: upload.evidenceId, state: workstream.state };
}

/** Domain of the sender address on a saved email, for matching its file to the right download. */
export const senderDomainOf = domainOf;
