import { readActiveHandle, createCaptureTag, listTagArrivals, readWorkstreamTag, revokeCaptureTag, taggedAddress, CaptureTagError } from "../../email-intake/capture-tags";
import { confirmCapturedEmail, importCapturedEmail } from "../../dataset-files-import";
import { getSupabaseSession } from "../../supabase/server";
import { isAdmin } from "../../workspace/server";
import { CiValidationError } from "../types";
import { saveFileFromUrl } from "./gated-downloads-wiring";
import { peekKit, startKit, syncKit, type KitDeps, type KitReport, type KitStart, type KitTags } from "./kit-flow";
import { getDiscoveryRepository } from "./server";

/**
 * Production wiring for the sign-up kit. The capture address belongs to a person's Supabase account, and the
 * kit is a workspace-admin feature: anyone else is refused before any mail is read or any address is made.
 */

async function session() {
  if (!isAdmin()) throw new CiValidationError("The sign-up kit with the capture address is for workspace admins.", "ADMIN_ONLY", 403);
  const { supabase, user } = await getSupabaseSession();
  if (!user || !supabase) throw new CiValidationError("Your account is not connected to email capture.", "CAPTURE_UNAVAILABLE", 409);
  return supabase;
}

function tags(supabase: Awaited<ReturnType<typeof session>>): KitTags {
  const addressFor = async (token: string) => {
    const handle = await readActiveHandle(supabase);
    if (!handle) throw new CaptureTagError("Choose your capture address in Settings first.", "NO_ADDRESS");
    return taggedAddress(handle, token);
  };
  return {
    async start(workstreamId, expectedSenderDomains) {
      const tag = await createCaptureTag(supabase, { workstreamId, expectedSenderDomains });
      return { tagId: tag.id, address: await addressFor(tag.token), expiresAt: tag.expiresAt };
    },
    async status(workstreamId) {
      const tag = await readWorkstreamTag(supabase, workstreamId);
      return tag ? { tagId: tag.id, address: await addressFor(tag.token), expiresAt: tag.expiresAt, state: tag.status } : null;
    },
    arrivals: (tagId) => listTagArrivals(supabase, tagId),
    revoke: (workstreamId) => revokeCaptureTag(supabase, workstreamId),
  };
}

/** Saves one arrived email as evidence for the workstream's company, with the person's start of the kit as consent. */
async function importEmail({ emailId, companyId }: { emailId: string; companyId: string }) {
  const prepared = await importCapturedEmail(emailId);
  if (prepared.status === "already_present") return { evidenceId: prepared.evidenceId };
  const draft = prepared.draft;
  const result = await confirmCapturedEmail({
    companyId, emailId, title: draft.title, content: draft.markdown, labels: draft.labels, shareWithDataset: true,
    file: { name: draft.name, type: draft.type, pages: draft.pages, sender: draft.sender, textReady: draft.textReady !== false },
  });
  return { evidenceId: result.evidenceId };
}

async function deps(): Promise<KitDeps> {
  return { repository: getDiscoveryRepository(), tags: tags(await session()), importEmail, saveFile: saveFileFromUrl, now: () => new Date().toISOString() };
}

const wrap = async <T>(work: () => Promise<T>): Promise<T> => {
  try { return await work(); }
  catch (error) {
    if (error instanceof CaptureTagError) throw new CiValidationError(error.message, error.code === "NO_ADDRESS" ? "NO_CAPTURE_ADDRESS" : "CAPTURE_UNAVAILABLE", error.code === "AUTH_REQUIRED" ? 401 : 409);
    throw error;
  }
};

export const startKitFor = (workstreamId: string): Promise<KitStart> => wrap(async () => startKit(await deps(), workstreamId));
export const syncKitFor = (workstreamId: string): Promise<KitReport> => wrap(async () => syncKit(await deps(), workstreamId));
export const peekKitFor = (workstreamId: string): Promise<KitReport> => wrap(async () => peekKit(await deps(), workstreamId));

/** Closes the address when a workstream is left out. Never throws and never needs admin: the tag is the person's own. */
export async function closeKitFor(workstreamId: string): Promise<void> {
  try {
    const { supabase, user } = await getSupabaseSession();
    if (user && supabase) await revokeCaptureTag(supabase, workstreamId);
  } catch {
    // The tag expires on its own; closing early is a courtesy.
  }
}
