import { companyIdentity } from "../company-identity";
import { CiValidationError, type CiCompany } from "../types";
import { normalizePublicUrl } from "../validation";
import {
  caseStoryQueries, directoryTargets, ownedDomainTargets, rankDirectories, readDirectory, scoreDirectory,
  type DirectoryCandidate,
} from "./customer-cases";
import type { DiscoveryOrigin } from "./lifecycle";
import type { D1DiscoveryRepository, DiscoveryWorkstream } from "./repository";
import { RELEASE_NOTES_CADENCE_HOURS } from "./release-notes-lane";

/**
 * Customer-cases lane: find the company's customer-stories directory, show how many stories it lists, and (after
 * a person confirms it) monitor it and collect the stories it lists. Network access and the source register are
 * injected, so the flow runs offline in tests.
 */

export interface CasesDeps {
  repository: D1DiscoveryRepository;
  company: Pick<CiCompany, "id" | "name" | "websiteUrl" | "status"> & Partial<Pick<CiCompany, "aliases" | "ownedDomains">>;
  existingCanonicalUrls: ReadonlySet<string>;
  /** The company's source at this address when it is already monitored. A directory found that way settles the lane without another confirmation. */
  existingSourceAt?: (url: string) => Promise<{ id: string; url: string; label: string } | null>;
  readHtml: (url: string) => Promise<{ html: string; finalUrl: string } | null>;
  /** Web search restricted to the company's own domain; absent when no provider is configured. */
  search?: (input: { query: string; domain: string }) => Promise<Array<{ url: string }>>;
  now: () => string;
}

const MAX_DIRECTORY_READS = 8;
const READ_BATCH = 4;

export interface CasesProposeResult { workstream: DiscoveryWorkstream; candidates: DirectoryCandidate[]; reused: boolean; adopted?: boolean }

/** A search hit inside a customers section stands for that section's directory. */
function sectionOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const at = segments.findIndex((segment) => /^(customer-stories|case-studies|case-study|success-stories|customers|stories)$/i.test(segment));
    return at >= 0 ? `${parsed.origin}/${segments.slice(0, at + 1).join("/")}` : null;
  } catch { return null; }
}

export async function proposeCustomerCases(deps: CasesDeps, options: { origin: DiscoveryOrigin; refresh?: boolean }): Promise<CasesProposeResult> {
  const { company } = deps;
  if (company.status !== "active") throw new CiValidationError("Archived companies are read-only.", "COMPANY_ARCHIVED", 409);
  if (!company.websiteUrl) throw new CiValidationError("Add the company's official website first.", "COMPANY_WEBSITE_REQUIRED", 422);
  const { workstream: started } = await deps.repository.ensure({ companyId: company.id, lane: "customer_cases", origin: options.origin, now: deps.now() });
  if (started.state === "awaiting_confirm" && !options.refresh) return { workstream: started, candidates: started.proposal as DirectoryCandidate[], reused: true };
  try {
    const home = await deps.readHtml(company.websiteUrl).catch(() => null);
    const targets = directoryTargets(company.websiteUrl, home?.html ?? null, MAX_DIRECTORY_READS);
    const owned = company.ownedDomains ?? [];
    for (const url of ownedDomainTargets(owned, company.websiteUrl)) if (!targets.includes(url)) targets.push(url);
    // One search on each domain the company owns: its website's and the others it declared.
    const domains = companyIdentity(company).hosts.slice(0, 3);
    if (deps.search) {
      for (const domain of domains) {
        const hits = await deps.search({ query: caseStoryQueries(company.name)[0]!, domain }).catch(() => []);
        for (const hit of hits) { const section = sectionOf(hit.url); if (section && !targets.includes(section)) targets.push(section); }
      }
    }
    const readings: Array<DirectoryCandidate | null> = [];
    const alreadyMonitored: DirectoryCandidate[] = [];
    const toRead = targets.slice(0, MAX_DIRECTORY_READS + owned.length * 2);
    for (let start = 0; start < toRead.length; start += READ_BATCH) {
      readings.push(...await Promise.all(toRead.slice(start, start + READ_BATCH).map(async (url) => {
        const page = await deps.readHtml(url).catch(() => null);
        if (!page) return null;
        const reading = readDirectory(page.html, page.finalUrl);
        const fresh = scoreDirectory(reading, { companyName: company.name, websiteUrl: company.websiteUrl, ownedDomains: owned, existingUrls: deps.existingCanonicalUrls });
        if (!fresh) {
          // Not offered because it is already a source: remember it, since it may be the answer.
          const known = scoreDirectory(reading, { companyName: company.name, websiteUrl: company.websiteUrl, ownedDomains: owned, existingUrls: new Set() });
          if (known) alreadyMonitored.push(known);
        }
        return fresh;
      })));
    }
    const candidates = rankDirectories(readings.filter((item): item is DirectoryCandidate => item !== null));
    if (!candidates.length && alreadyMonitored.length && deps.existingSourceAt) {
      const best = rankDirectories(alreadyMonitored)[0]!;
      const source = await deps.existingSourceAt(best.url).catch(() => null);
      if (source) {
        const parked = started.state === "awaiting_confirm" ? started : await deps.repository.transition(started.id, "propose", { now: deps.now(), proposal: [], detail: { adopted: true } });
        const workstream = await deps.repository.transition(parked.id, "confirm_monitor", {
          now: deps.now(), chosen: [{ sourceId: source.id, url: source.url, label: source.label, entered: "existing", stories: best.stories }], detail: { sourceId: source.id, entered: "existing" },
        });
        return { workstream, candidates: [], reused: false, adopted: true };
      }
    }
    const workstream = await deps.repository.transition(started.id, "propose", { now: deps.now(), proposal: candidates, detail: { read: toRead.length, found: candidates.length } });
    return { workstream, candidates, reused: false };
  } catch (error) {
    if (started.state === "proposed" || started.state === "awaiting_confirm" || started.state === "monitoring") {
      await deps.repository.transition(started.id, "fail", { now: deps.now(), detail: { code: "PROPOSE_FAILED" } }).catch(() => undefined);
    }
    throw error;
  }
}

export interface CasesConfirmDeps {
  repository: D1DiscoveryRepository;
  createSource: (input: { companyId: string; url: string; label: string; cadenceHours: number }) => Promise<{ id: string; url: string; label: string }>;
  findSource: (companyId: string, canonicalUrl: string) => Promise<{ id: string; url: string; label: string } | null>;
  noteSource: (sourceId: string, note: string) => Promise<void>;
  /** Captures the directory and collects the first batch of stories. Never throws; says what happened. */
  firstCollect: (sourceId: string) => Promise<{ captured: number; note: string | null }>;
  now: () => string;
}

/** The person confirmed a directory: monitor it monthly, then collect the first stories so the lane delivers right away. */
export async function confirmCustomerCases(deps: CasesConfirmDeps, input: { workstreamId: string; url: string }): Promise<DiscoveryWorkstream> {
  const workstream = await deps.repository.get(input.workstreamId);
  if (!workstream || workstream.lane !== "customer_cases") throw new CiValidationError("This customer-cases workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
  if (workstream.state !== "awaiting_confirm") throw new CiValidationError("This workstream is not waiting for a choice.", "TRANSITION_NOT_ALLOWED", 409);
  const canonicalUrl = normalizePublicUrl(input.url);
  const proposed = (workstream.proposal as DirectoryCandidate[]).find((candidate) => candidate.url === canonicalUrl.replace(/\/+$/, "") || candidate.url === input.url);
  let source = await deps.findSource(workstream.companyId, canonicalUrl);
  if (!source) {
    source = await deps.createSource({ companyId: workstream.companyId, url: canonicalUrl, label: proposed?.label ?? "Customer stories", cadenceHours: RELEASE_NOTES_CADENCE_HOURS });
    await deps.noteSource(source.id, `Customer stories, confirmed in content discovery${proposed ? ` · ${proposed.stories}${proposed.paginated ? "+" : ""} stories listed` : " · address entered by hand"}`.slice(0, 500));
  }
  const first = await deps.firstCollect(source.id);
  return deps.repository.transition(workstream.id, "confirm_monitor", {
    now: deps.now(), chosen: [{ sourceId: source.id, url: source.url, label: source.label, entered: proposed ? "proposed" : "manual", firstCollected: first.captured }],
    detail: { sourceId: source.id, entered: proposed ? "proposed" : "manual", firstCollected: first.captured, ...(first.note ? { note: first.note } : {}) },
  });
}
