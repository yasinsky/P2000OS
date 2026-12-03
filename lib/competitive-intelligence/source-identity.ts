import { assessSourceIdentity, trustTier } from "./source-discovery";
import type { CiCompany, CiSource } from "./types";

/**
 * Identity check for sources a person configured by hand (discovery already checks the ones it
 * finds). A third-party page that names the company but shows none of its category terms, or does
 * not name it at all, may belong to another organisation with the same name. Such a source is held
 * (state "blocked", with this note) until a person confirms it; nothing is deleted.
 */

export const IDENTITY_MISMATCH_PREFIX = "Identity mismatch:";
export const IDENTITY_CONFIRMED_NOTE = "Identity confirmed by you.";

export function isIdentityHeld(source: Pick<CiSource, "monitoringState" | "registerNote">): boolean {
  return source.monitoringState === "blocked" && (source.registerNote ?? "").startsWith(IDENTITY_MISMATCH_PREFIX);
}

/**
 * What a source-register row offers. A held source is never offered Capture: the scan route
 * refuses it (400 SOURCE_IDENTITY_MISMATCH) until someone confirms the organisation, so the row
 * offers that confirmation instead.
 */
export function sourceRowAction(row: {
  kind: "source" | "candidate";
  companyStatus: "active" | "archived";
  monitoringState: string;
  note: string | null;
}): "none" | "read_only" | "held" | "capture" {
  if (row.kind !== "source") return "none";
  if (row.companyStatus === "archived") return "read_only";
  return isIdentityHeld({ monitoringState: row.monitoringState as CiSource["monitoringState"], registerNote: row.note }) ? "held" : "capture";
}

export function isIdentityConfirmed(source: Pick<CiSource, "registerNote">): boolean {
  return (source.registerNote ?? "").startsWith(IDENTITY_CONFIRMED_NOTE);
}

/** A short reason when the captured page does not look like this company, otherwise null. */
export function sourceIdentityMismatch(input: {
  company: Pick<CiCompany, "name" | "websiteUrl" | "legalEntities"> & Partial<Pick<CiCompany, "aliases" | "ownedDomains" | "nameShared">>;
  source: Pick<CiSource, "canonicalUrl" | "registerNote">;
  title: string;
  text: string;
  vocabulary?: readonly string[];
}): string | null {
  if (isIdentityConfirmed(input.source) || !input.text.trim()) return null;
  const tier = trustTier({ candidateUrl: input.source.canonicalUrl, websiteUrl: input.company.websiteUrl, linkedFromOfficial: false, reciprocal: false, ownedHosts: input.company.ownedDomains });
  if (tier === "A") return null;
  const identity = assessSourceIdentity({
    companyName: input.company.name,
    aliases: [...input.company.legalEntities, ...(input.company.aliases ?? [])],
    tier,
    linkedFromOfficial: false,
    reciprocal: false,
    title: input.title,
    text: input.text,
    vocabulary: input.vocabulary,
    nameShared: input.company.nameShared,
  });
  if (identity.verdict !== "rejected") return null;
  return `${IDENTITY_MISMATCH_PREFIX} this source may belong to a different organisation than ${input.company.name}. ${identity.reasons.at(-1) ?? ""}`.trim().slice(0, 480);
}
