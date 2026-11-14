import {
  MAX_FILE_BYTES, contentKey, findDuplicate,
  type CompanyCandidate, type DuplicateKey, type FileDraft, type ReleaseDraft,
} from "../dataset-files";
import { FileConvertError, convertFile } from "../dataset-files-convert";
import { draftBlocks, editModal, readEditSubmission, readSelections, textBlocks, escapeMrkdwn } from "./blocks";
import { SlackApiError, type SlackClient } from "./client";
import { createDraft, getDraft, moveDraft, setDraftMessage, updateDraftContent } from "./store";

/**
 * A file sent to the bot goes through the same deterministic converter as an upload in Dataset Files,
 * waits as a draft, and becomes evidence only when the person presses Add. No AI is called here.
 * Everything in this module runs inside the person's workspace (runInWorkspace).
 */

export interface SlackFile { id?: string; name?: string; size?: number; url_private_download?: string; url_private?: string }

type Asset = NonNullable<FileDraft["asset"]>;

/** The Dataset operations intake needs; replaced by fakes in tests. */
export interface IntakeDeps {
  listCompanies(): Promise<CompanyCandidate[]>;
  duplicateKeys(): Promise<DuplicateKey[]>;
  storeOriginal(bytes: ArrayBuffer, type: string, name: string): Promise<Asset | null>;
  classifyRelease(release: ReleaseDraft, companyId: string | null): Promise<{ status: "new" | "new_version" } | { status: "skipped"; reason: string }>;
  confirm(input: Record<string, unknown>): Promise<{ evidenceId: string; status: string }>;
}

export function datasetDeps(): IntakeDeps {
  return {
    async listCompanies() {
      const { getCiRepository } = await import("../competitive-intelligence/repository");
      return (await getCiRepository().listCompanies())
        .filter((company) => company.status === "active")
        .map((company) => ({ id: company.id, name: company.name, websiteUrl: company.websiteUrl }));
    },
    async duplicateKeys() {
      const { getCiRepository } = await import("../competitive-intelligence/repository");
      return getCiRepository().listDuplicateKeys();
    },
    async storeOriginal(bytes, type, name) {
      return (await import("../file-assets")).storeOriginal(bytes, type, name);
    },
    async classifyRelease(release, companyId) {
      return (await import("../dataset-files-release")).classifyRelease(release, companyId, undefined);
    },
    async confirm(input) {
      return (await import("../dataset-files-review-server")).confirmReviewedUpload(input);
    },
  };
}

export interface IntakeContext {
  client: SlackClient;
  db: D1Database;
  teamId: string;
  channelId: string;
  slackUserId: string;
  /** Where "Open in PMM OS" points. */
  baseUrl: string;
  deps: IntakeDeps;
}

const filesLink = (baseUrl: string) => `${baseUrl.replace(/\/$/, "")}/dataset?tab=files`;

export const HELP_TEXT = "Send me a file (.eml, .pdf, .pptx or .md, up to 8 MB) and I will read it, show you the company and labels I recognised, and add it to your Dataset once you confirm.";

/** Converts one Slack file and replies with the recognised details. Nothing is added to the Dataset here. */
export async function prepareFile(file: SlackFile, context: IntakeContext, threadTs?: string): Promise<void> {
  const { client, deps } = context;
  const name = (file.name ?? "file").slice(0, 300);
  const reply = (text: string) => client.postMessage(context.channelId, text, textBlocks(text), threadTs);
  const url = file.url_private_download ?? file.url_private;
  if (!url) { await reply(`I could not read *${escapeMrkdwn(name)}*: Slack did not share its contents with me.`); return; }

  const downloaded: { bytes: ArrayBuffer | null } = { bytes: null };
  let draft: FileDraft;
  const companies = await deps.listCompanies();
  try {
    // convertFile checks the type and size before it asks for the bytes, so an unsupported file is never downloaded.
    draft = await convertFile({
      name, size: Number(file.size) || 0,
      arrayBuffer: async () => (downloaded.bytes ??= await client.downloadFile(url, MAX_FILE_BYTES)),
    }, companies);
  } catch (error) {
    if (error instanceof FileConvertError) { await reply(`*${escapeMrkdwn(name)}*: ${escapeMrkdwn(error.message)}`); return; }
    if (error instanceof SlackApiError) {
      await reply(error.code === "too_large"
        ? `*${escapeMrkdwn(name)}*: File is larger than 8 MB.`
        : `I could not download *${escapeMrkdwn(name)}* from Slack. If this keeps happening, reconnect Slack in PMM OS Settings.`);
      return;
    }
    throw error;
  }

  if (draft.release) {
    const verdict = await deps.classifyRelease(draft.release, draft.companyId);
    if (verdict.status === "skipped") { await reply(`*${escapeMrkdwn(name)}* was not added: this release-notes entry is ${escapeMrkdwn(verdict.reason)}.`); return; }
    draft.release.status = verdict.status;
  }
  const duplicate = findDuplicate(
    { title: draft.title, companyId: draft.companyId, sender: draft.sender, date: draft.date, key: contentKey(draft.markdown) },
    await deps.duplicateKeys(),
  );
  const asset = downloaded.bytes ? await deps.storeOriginal(downloaded.bytes, draft.type, name) : null;
  const complete: FileDraft = { ...draft, duplicate, asset };
  const draftId = await createDraft(context.db, { teamId: context.teamId, channelId: context.channelId, slackUserId: context.slackUserId, draft: complete });
  const ts = await client.postMessage(context.channelId, `I read ${name}. Confirm the company and labels to add it to your Dataset.`, draftBlocks(draftId, complete, companies), threadTs);
  if (ts) await setDraftMessage(context.db, draftId, ts);
}

function confirmPayload(draft: FileDraft): Record<string, unknown> {
  return {
    companyId: draft.companyId,
    title: draft.title,
    content: draft.markdown,
    publishedAt: draft.date,
    labels: draft.labels,
    fields: draft.fields ?? { documentType: "", product: "", sourceUrl: "" },
    ...(draft.release ? { releaseNote: draft.release } : {}),
    file: { name: draft.name, type: draft.type, pages: draft.pages, sender: draft.sender, sourceHtml: draft.sourceHtml, asset: draft.asset ?? null, textReady: draft.textReady },
  };
}

/** Why a confirmation was refused, in words for the person. Unknown failures stay generic. */
function refusal(error: unknown): string {
  const known = error as { code?: unknown; status?: unknown; message?: unknown };
  if (known?.code === "RESOLUTION_REQUIRED") {
    return "This file contradicts statements already in your Dataset, and that needs a decision from you. Upload it in PMM OS under Dataset, Files to resolve it there.";
  }
  if (typeof known?.code === "string" && typeof known.status === "number" && known.status < 500 && typeof known.message === "string") return known.message;
  return "Something went wrong while adding this file. Nothing was added; try again.";
}

async function show(context: IntakeContext, messageTs: string | null, text: string, blocks: unknown[]) {
  if (messageTs) await context.client.updateMessage(context.channelId, messageTs, text, blocks);
  else await context.client.postMessage(context.channelId, text, blocks);
}

/** Keeps what the person chose in the message, so rebuilding the message does not reset it. */
async function withSelections(context: IntakeContext, draftId: string, stateValues: unknown) {
  const stored = await getDraft(context.db, draftId, context.slackUserId);
  if (!stored || stored.state !== "pending") return null;
  const draft: FileDraft = { ...stored.draft, ...readSelections(stateValues, stored.draft) };
  await updateDraftContent(context.db, draftId, draft);
  return { ...stored, draft };
}

/** Add to Dataset: the same confirmation the Files page runs, at most once per draft. */
export async function confirmDraft(draftId: string, stateValues: unknown, context: IntakeContext): Promise<void> {
  const stored = await withSelections(context, draftId, stateValues);
  if (!stored) return;
  const { draft, messageTs } = stored;
  const companies = await context.deps.listCompanies();
  const company = companies.find((entry) => entry.id === draft.companyId);
  if (!company) {
    await show(context, messageTs, "Choose a company first.", draftBlocks(draftId, { ...draft, companyId: null }, companies, "Choose a company first."));
    return;
  }
  if (!(await moveDraft(context.db, draftId, "pending", "confirming"))) return;
  try {
    const result = await context.deps.confirm(confirmPayload(draft));
    await moveDraft(context.db, draftId, "confirming", "added", result.evidenceId);
    const text = `${result.status === "already_present" ? "Already in" : "Added to"} your Dataset: *${escapeMrkdwn(draft.title)}* · ${escapeMrkdwn(company.name)}${draft.labels.length ? ` · ${draft.labels.map(escapeMrkdwn).join(", ")}` : ""}\n<${filesLink(context.baseUrl)}|Open Dataset Files in PMM OS>`;
    await show(context, messageTs, `Added ${draft.title} to your Dataset.`, textBlocks(`:white_check_mark: ${text}`));
  } catch (error) {
    await moveDraft(context.db, draftId, "confirming", "pending");
    const note = refusal(error);
    if (!(error as { code?: unknown })?.code) console.error("slack_intake_confirm_failed", error instanceof Error ? error.message : "error");
    await show(context, messageTs, note, draftBlocks(draftId, draft, companies, note));
  }
}

export async function dismissDraft(draftId: string, context: IntakeContext): Promise<void> {
  const stored = await getDraft(context.db, draftId, context.slackUserId);
  if (!stored || !(await moveDraft(context.db, draftId, "pending", "dismissed"))) return;
  const text = `Dismissed *${escapeMrkdwn(stored.draft.title)}*. Nothing was added to your Dataset.`;
  await show(context, stored.messageTs, text, textBlocks(text));
}

export async function openEdit(draftId: string, stateValues: unknown, triggerId: string, context: IntakeContext): Promise<void> {
  const stored = await getDraft(context.db, draftId, context.slackUserId);
  if (!stored || stored.state !== "pending") return;
  // Open first: Slack's trigger is only valid for three seconds.
  await context.client.openView(triggerId, editModal(draftId, stored.draft));
  await withSelections(context, draftId, stateValues);
}

/** Saves the title and date from the edit dialog and refreshes the confirmation message. */
export async function applyEdit(draftId: string, viewValues: unknown, context: IntakeContext): Promise<void> {
  const stored = await getDraft(context.db, draftId, context.slackUserId);
  if (!stored || stored.state !== "pending") return;
  const { title, date } = readEditSubmission(viewValues);
  const draft: FileDraft = { ...stored.draft, title: title || stored.draft.title, date: date ?? stored.draft.date };
  await updateDraftContent(context.db, draftId, draft);
  await show(context, stored.messageTs, `Updated ${draft.title}.`, draftBlocks(draftId, draft, await context.deps.listCompanies()));
}
