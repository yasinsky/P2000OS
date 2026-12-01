import { readOriginal } from "../../file-assets";
import type { FileDraft } from "../../dataset-files";
import { linksFromEml } from "./kit-drop-wiring";
import { processFile, processMail } from "./kit-flow";
import { saveFileFromUrl } from "./gated-downloads-wiring";
import { getDiscoveryRepository } from "./server";

/**
 * A file confirmed in Slack for a company that has a download waiting for a file counts toward that workstream:
 * a PDF or deck fills the asset it belongs to, and an email goes through the same reading as one dropped in the
 * kit. The evidence already exists (the person pressed Add); this only links it. Returns a sentence for the
 * Slack message, or null when nothing was waiting. Never throws: the file is in the Dataset either way.
 */
export async function attachConfirmedFile(input: { companyId: string; evidenceId: string; draft: Pick<FileDraft, "type" | "title" | "asset" | "sender"> }): Promise<string | null> {
  try {
    const repository = getDiscoveryRepository();
    if (!(await repository.ready())) return null;
    const workstream = (await repository.list({ companyId: input.companyId, states: ["awaiting_manual", "awaiting_file"] })).find((item) => item.lane === "gated_downloads");
    if (!workstream) return null;
    const handle = {
      repository, saveFile: saveFileFromUrl, now: () => new Date().toISOString(),
      tags: { revoke: async (id: string) => { await (await import("./kit-wiring")).closeKitFor(id); } },
    };
    const key = `slack:${input.evidenceId}`;
    const company = workstream.companyName ?? "this company";

    if (input.draft.type === "pdf" || input.draft.type === "pptx") {
      const result = await processFile(handle, workstream, { key, title: input.draft.title, evidenceId: input.evidenceId, senderDomain: null });
      if (!result.matched) return null;
      return result.workstream.state === "done"
        ? `Counted for the ${company} downloads. Every chosen download is in.`
        : `Counted for the ${company} download “${result.matched.title}”.`;
    }

    if (input.draft.type === "eml" && input.draft.asset?.key) {
      const original = await readOriginal(input.draft.asset.key);
      if (!original) return null;
      const bytes = await new Response(original.body).arrayBuffer();
      const mail = await linksFromEml(bytes);
      const result = await processMail(handle, workstream, { key, subject: input.draft.title, senderEmail: mail.senderEmail, bodyText: mail.bodyText, links: mail.links, emailEvidenceId: input.evidenceId });
      switch (result.outcome.outcome) {
        case "saved": return `Counted for the ${company} downloads, and its file was saved.`;
        case "needs_click": return `This is a confirmation email for the ${company} download. Click its link, then send the next email.${result.outcome.confirmationLink ? ` ${result.outcome.confirmationLink.url}` : ""}`;
        case "file_failed": return `Linked to the ${company} downloads, but its file could not be fetched. Upload the file itself.`;
        default: return null;
      }
    }
    return null;
  } catch (error) {
    console.error("slack_discovery_attach_failed", error instanceof Error ? error.message : "error");
    return null;
  }
}
