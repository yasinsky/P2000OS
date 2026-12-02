import { registrableHost } from "../company-identity";
import { CiValidationError, type CiCompany } from "../types";
import type { D1DiscoveryRepository, DiscoveryWorkstream } from "./repository";
import type { DiscoveryOrigin } from "./lifecycle";
import {
  findAssets, listingTargets, rankAssets, readGate, surveyAssets, MAX_GATED_CANDIDATES, MAX_KEPT_CANDIDATES,
  type AssetType, type FoundAsset, type Gate, type RankedAsset, type Survey,
} from "./gated-downloads";

/**
 * Gated-downloads lane: find the company's top downloadable assets, then (after the person chooses) save the
 * ones that need no sign-up and leave the gated ones for a manual step. Network access, storage and evidence
 * writing are injected, so the flow runs offline in tests.
 */

export interface GatedDeps {
  repository: D1DiscoveryRepository;
  company: Pick<CiCompany, "id" | "name" | "websiteUrl" | "status"> & Partial<Pick<CiCompany, "ownedDomains">>;
  /** Raw HTML of a public page; null when it cannot be read (missing, blocked, not HTML). */
  readHtml: (url: string) => Promise<{ html: string; finalUrl: string } | null>;
  /** Evidence per buying stage for this company, to favour what is missing. Optional. */
  stageCounts?: () => Promise<Record<string, number> | undefined>;
  /** URLs already stored as evidence for this company. */
  storedUrls?: ReadonlySet<string>;
  /** Product names and taglines already followed for this company; used to rank what is about them. */
  productTerms?: () => Promise<string[]>;
  now: () => string;
}

/** Landing pages read to learn which downloads ask for an email. Enough to count the targets on a typical site. */
const MAX_LANDING_READS = 16;
/** Other domains of the company read for downloads, besides its website. */
const MAX_OTHER_SITES = 2;
const READ_BATCH = 4;

export interface GatedProposeResult {
  workstream: DiscoveryWorkstream;
  /** Best first, up to ten. The first three are the target shown to the person. */
  candidates: RankedAsset[];
  survey: Survey | null;
  reused: boolean;
}

/** A monthly look for new downloads only proposes ones at least this strong, so it stays quiet unless something is worth a decision. */
export const MONTHLY_MIN_SCORE = 45;

export async function proposeGatedDownloads(deps: GatedDeps, options: { origin: DiscoveryOrigin; refresh?: boolean; onlyNew?: boolean }): Promise<GatedProposeResult> {
  const { company } = deps;
  if (company.status !== "active") throw new CiValidationError("Archived companies are read-only.", "COMPANY_ARCHIVED", 409);
  if (!company.websiteUrl) throw new CiValidationError("Add the company's official website first.", "COMPANY_WEBSITE_REQUIRED", 422);
  const { workstream: started } = await deps.repository.ensure({ companyId: company.id, lane: "gated_downloads", origin: options.origin, now: deps.now() });
  if (started.state === "awaiting_confirm" && !options.refresh) {
    return { workstream: started, candidates: started.proposal as RankedAsset[], survey: await deps.repository.latestDetail(started.id, "propose").then((detail) => (detail?.survey as Survey | undefined) ?? null), reused: true };
  }
  try {
    const home = await deps.readHtml(company.websiteUrl).catch(() => null);
    const targets = listingTargets(company.websiteUrl, home?.html ?? null);
    // The company's other domains hold its content too (an old brand's resources): read each one's home page and usual directories.
    const ownSite = registrableHost(company.websiteUrl);
    const otherSites = (company.ownedDomains ?? []).filter((domain) => registrableHost(domain) !== ownSite).slice(0, MAX_OTHER_SITES);
    const otherHomes = await Promise.all(otherSites.map(async (domain) => ({ domain, page: await deps.readHtml(`https://${domain}/`).catch(() => null) })));
    for (const { domain, page } of otherHomes) for (const url of listingTargets(`https://${domain}/`, page?.html ?? null, 3)) if (!targets.includes(url)) targets.push(url);
    const pages = await Promise.all(targets.map((url) => deps.readHtml(url).catch(() => null)));
    const all = new Map<string, FoundAsset>();
    const sources = [
      ...(home ? [{ html: home.html, url: home.finalUrl }] : []),
      ...otherHomes.flatMap(({ page }) => (page ? [{ html: page.html, url: page.finalUrl }] : [])),
      ...pages.flatMap((page) => (page ? [{ html: page.html, url: page.finalUrl }] : [])),
    ];
    for (const source of sources) for (const asset of findAssets(source.html, source.url)) if (!all.has(asset.url)) all.set(asset.url, asset);

    // A monthly look only wants what is new: not the downloads already chosen, and not what is already stored.
    const previous = (started.chosen as Array<{ url?: string; landingUrl?: string | null }>).flatMap((asset) => [asset.url, asset.landingUrl]).filter((url): url is string => Boolean(url));
    const context = {
      stageCounts: await deps.stageCounts?.().catch(() => undefined), now: new Date(deps.now()),
      storedUrls: options.onlyNew ? new Set([...(deps.storedUrls ?? []), ...previous]) : deps.storedUrls,
      productTerms: await deps.productTerms?.().catch(() => undefined),
    };

    // Learn which downloads ask for an email by reading their landing pages, most promising first.
    const unread = [...all.values()].filter((asset) => asset.gate === "unknown" && asset.landingUrl);
    const toRead = rankAssets(unread, context, unread.length).map((ranked) => all.get(ranked.url)!).slice(0, MAX_LANDING_READS);
    const readings = new Map<string, FoundAsset>();
    for (let start = 0; start < toRead.length; start += READ_BATCH) {
      await Promise.all(toRead.slice(start, start + READ_BATCH).map(async (asset) => {
        const page = await deps.readHtml(asset.landingUrl!).catch(() => null);
        if (!page) return;
        const reading = readGate(page.html, page.finalUrl);
        const generic = /^(download|read more|learn more|view|read)/i.test(asset.title) || asset.title.length < 6;
        readings.set(asset.url, {
          ...asset, gate: reading.gate, url: reading.gate === "direct" && reading.fileUrl ? reading.fileUrl : asset.url,
          title: generic && reading.title ? reading.title.slice(0, 160) : asset.title,
        });
      }));
    }
    const resolved = [...all.values()].map((asset) => readings.get(asset.url) ?? asset);
    const survey = surveyAssets(resolved, { pagesRead: sources.length, landingPagesRead: readings.size, capped: unread.length > MAX_LANDING_READS });
    let candidates = rankAssets(resolved, context, MAX_KEPT_CANDIDATES);
    if (options.onlyNew) {
      candidates = candidates.filter((candidate) => candidate.score >= MONTHLY_MIN_SCORE);
      if (!candidates.length) {
        // Nothing new worth a decision: remember that it was looked at so it is not looked at again for a month.
        const quiet = await deps.repository.annotate(started.id, { kind: "monthly_checked", now: deps.now(), detail: { survey, found: 0 } });
        return { workstream: quiet, candidates: [], survey, reused: false };
      }
    }
    const workstream = await deps.repository.transition(started.id, "propose", {
      now: deps.now(), proposal: candidates, detail: { survey, shown: Math.min(candidates.length, MAX_GATED_CANDIDATES), kept: candidates.length },
    });
    return { workstream, candidates, survey, reused: false };
  } catch (error) {
    if (started.state === "proposed" || started.state === "awaiting_confirm" || started.state === "monitoring") {
      await deps.repository.transition(started.id, "fail", { now: deps.now(), detail: { code: "PROPOSE_FAILED" } }).catch(() => undefined);
    }
    throw error;
  }
}

export interface ChosenAsset {
  url: string;
  landingUrl: string | null;
  title: string;
  assetType: AssetType;
  gate: Gate;
  status: "saved" | "needs_manual";
  evidenceId?: string;
  /** Why a file that should have been reachable was not saved. */
  failure?: string;
}

export interface ChooseDeps {
  repository: D1DiscoveryRepository;
  /** Fetches the file and stores it as evidence for the company. Throws a safe message when it cannot. */
  saveAsset: (input: { companyId: string; workstreamId: string; asset: RankedAsset }) => Promise<{ evidenceId: string }>;
  now: () => string;
}

const hostOf = (url: string | null) => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : null; } catch { return null; } };

/**
 * The person chose up to three assets. Files that need no sign-up are saved now; the rest wait for a manual
 * step. When everything was saved the lane is done; otherwise it waits for the person.
 */
export async function chooseDownloads(deps: ChooseDeps, input: { workstreamId: string; urls: string[] }): Promise<DiscoveryWorkstream> {
  const workstream = await deps.repository.get(input.workstreamId);
  if (!workstream || workstream.lane !== "gated_downloads") throw new CiValidationError("This downloads workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
  if (workstream.state !== "awaiting_confirm") throw new CiValidationError("This workstream is not waiting for a choice.", "TRANSITION_NOT_ALLOWED", 409);
  const proposal = workstream.proposal as RankedAsset[];
  const picked = [...new Set(input.urls)].map((url) => proposal.find((asset) => asset.url === url)).filter((asset): asset is RankedAsset => Boolean(asset)).slice(0, MAX_GATED_CANDIDATES);
  if (!picked.length) throw new CiValidationError("Choose at least one of the proposed downloads.", "NOTHING_CHOSEN");

  const chosen: ChosenAsset[] = [];
  for (const asset of picked) {
    const base = { url: asset.url, landingUrl: asset.landingUrl, title: asset.title, assetType: asset.assetType, gate: asset.gate };
    if (asset.gate !== "direct") { chosen.push({ ...base, status: "needs_manual" }); continue; }
    try {
      const { evidenceId } = await deps.saveAsset({ companyId: workstream.companyId, workstreamId: workstream.id, asset });
      await deps.repository.linkEvidence(workstream.id, evidenceId, "file", deps.now());
      chosen.push({ ...base, status: "saved", evidenceId });
    } catch (error) {
      chosen.push({ ...base, status: "needs_manual", failure: error instanceof Error ? error.message.slice(0, 200) : "The file could not be saved." });
    }
  }
  const allSaved = chosen.every((asset) => asset.status === "saved");
  if (allSaved) return deps.repository.transition(workstream.id, "complete", { now: deps.now(), chosen, detail: { saved: chosen.length } });
  const domains = [...new Set(chosen.filter((asset) => asset.status === "needs_manual").map((asset) => hostOf(asset.landingUrl ?? asset.url)).filter((host): host is string => Boolean(host)))];
  return deps.repository.transition(workstream.id, "confirm_manual", {
    now: deps.now(), chosen, expectedSenderDomains: domains,
    detail: { saved: chosen.filter((asset) => asset.status === "saved").length, needsManual: chosen.filter((asset) => asset.status === "needs_manual").length },
  });
}
