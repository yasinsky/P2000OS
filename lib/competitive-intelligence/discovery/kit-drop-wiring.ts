import PostalMime from "postal-mime";
import { MAX_FILE_BYTES } from "../../dataset-files";
import { convertFile } from "../../dataset-files-convert";
import { storeOriginal } from "../../file-assets";
import { classifyEmailLink, extractLinksFromHtml } from "../../../supabase/functions/_shared/link-evidence";
import { getCiRepository } from "../repository";
import { getCompetitiveIntelligenceService } from "../service";
import { CiValidationError } from "../types";
import type { KitLink } from "./kit";
import { dropIntoWorkstream, type DropDeps, type DropReport, type SavedEmail, type SavedUpload } from "./kit-drop";
import { saveFileFromUrl } from "./gated-downloads-wiring";
import { getDiscoveryRepository } from "./server";

/** Production wiring for the own-email path: dropped .eml and uploaded files become evidence for the workstream's company. */

async function companyCandidate(companyId: string) {
  const company = await getCiRepository().getCompany(companyId);
  if (!company || company.status !== "active") throw new CiValidationError("Choose an active company.", "COMPANY_NOT_FOUND", 404);
  return [{ id: company.id, name: company.name, websiteUrl: company.websiteUrl }];
}

/** Links of an email, classified by shape the same way as mail that arrives at the capture address. */
export async function linksFromEml(bytes: ArrayBuffer): Promise<{ links: KitLink[]; bodyText: string | null; senderEmail: string | null }> {
  const parsed = await PostalMime.parse(bytes);
  const links = extractLinksFromHtml(parsed.html ?? "", parsed.text ?? "").map((link): KitLink => ({
    rawUrl: link.url, resolvedUrl: null, label: link.label, category: classifyEmailLink({ url: link.url, label: link.label }),
  }));
  return { links, bodyText: parsed.text ?? null, senderEmail: parsed.from?.address?.toLowerCase() ?? null };
}

async function saveEmail({ companyId, name, bytes }: { companyId: string; name: string; bytes: ArrayBuffer }): Promise<SavedEmail> {
  const draft = await convertFile({ name, size: bytes.byteLength, arrayBuffer: async () => bytes }, await companyCandidate(companyId));
  const mail = await linksFromEml(bytes);
  const asset = await storeOriginal(bytes, "eml", name);
  const result = await getCompetitiveIntelligenceService().capturePlainText({
    companyId, title: draft.title, content: draft.markdown, publishedAt: draft.date, labels: draft.labels,
    file: { name, type: "eml", pages: draft.pages, sender: draft.sender, sourceHtml: draft.sourceHtml, ...(asset ? { asset } : {}), textReady: draft.textReady !== false },
  }, { fields: { documentType: "Email", product: "", sourceUrl: "" } });
  return { evidenceId: result.duplicateOfId ?? result.evidenceId, subject: draft.title, senderEmail: mail.senderEmail, bodyText: mail.bodyText, links: mail.links };
}

async function saveUpload({ companyId, name, bytes, kind }: { companyId: string; name: string; bytes: ArrayBuffer; kind: "pdf" | "pptx" }): Promise<SavedUpload> {
  const draft = await convertFile({ name, size: bytes.byteLength, arrayBuffer: async () => bytes }, await companyCandidate(companyId));
  const asset = await storeOriginal(bytes, kind, name);
  const result = await getCompetitiveIntelligenceService().capturePlainText({
    companyId, title: draft.title, content: draft.markdown, publishedAt: draft.date, labels: draft.labels,
    file: { name, type: kind, pages: draft.pages, sender: null, ...(asset ? { asset } : {}), textReady: draft.textReady !== false },
  }, { fields: { documentType: "Download", product: "", sourceUrl: "" } });
  return { evidenceId: result.duplicateOfId ?? result.evidenceId, title: draft.title, senderDomain: null };
}

export async function dropFileFor(workstreamId: string, file: { name: string; size: number; bytes: ArrayBuffer }): Promise<DropReport> {
  if (file.size > MAX_FILE_BYTES) throw new CiValidationError("The file is larger than 8 MB.", "FILE_TOO_LARGE", 413);
  const deps: DropDeps = {
    repository: getDiscoveryRepository(), saveEmail, saveUpload, saveFile: saveFileFromUrl, now: () => new Date().toISOString(),
    closeAddress: async (id) => { await (await import("./kit-wiring")).closeKitFor(id); },
  };
  return dropIntoWorkstream(deps, workstreamId, { name: file.name, bytes: file.bytes });
}
