import { assessSourceIdentity } from "../source-discovery";
import { conventionalSourceUrls } from "../site-structure";
import { companyIdentity, registrableHost } from "../company-identity";
import { deriveVocabulary } from "../company-vocabulary";
import { CiValidationError, type CiCompany } from "../types";
import { normalizePublicUrl } from "../validation";
import type { D1DiscoveryRepository, DiscoveryWorkstream } from "./repository";
import {
  RELEASE_NOTES_CADENCE_HOURS, needsProbing, rankReleaseNotes, releaseNotesQueries,
  type RawHit, type ReleaseNotesCandidate,
} from "./release-notes-lane";
import type { DiscoveryOrigin } from "./lifecycle";

/**
 * Release-notes lane: find candidates, then (after a person confirms one) register it as a monitored source.
 * Everything that touches the network or the source register is injected, so the flow runs offline in tests.
 */

export interface ReleaseNotesDeps {
  repository: D1DiscoveryRepository;
  company: Pick<CiCompany, "id" | "name" | "websiteUrl" | "status"> & Partial<Pick<CiCompany, "aliases" | "ownedDomains" | "legalEntities" | "nameShared">>;
  aliases?: string[];
  existingCanonicalUrls: ReadonlySet<string>;
  /** Web search; absent when no search provider is configured. Returns hits, never throws on "no results". */
  search?: (input: { query: string; domain: string | null }) => Promise<Array<{ url: string; title?: string; snippet?: string }>>;
  /** The company's release-notes source that is already monitored, if any. Found before discovery existed, it settles the lane without a search. */
  existingSource?: () => Promise<{ id: string; url: string; label: string } | null>;
  /** Release-notes pages the earlier scan of the company's site already found (and a person did not ignore). Free to read; they come before any search. */
  knownHits?: () => Promise<Array<{ url: string; title?: string }>>;
  /** Sites already decided against for this company (another organisation with a similar name). */
  lookalikes?: {
    list: () => Promise<Array<{ url: string; host: string; reason: string }>>;
    remember: (input: { url: string; reason: string; decidedBy: "auto" | "person" }) => Promise<void>;
    forget: (url: string) => Promise<void>;
  };
  /** Pages of the company's own site, read for the words that say what field it is in. Absent or empty: the field is unknown. */
  ownPages?: () => Promise<Array<{ title: string; text: string }>>;
  /** Reads a page; null when it cannot be read (missing, blocked, not public). */
  readPage: (url: string) => Promise<{ title: string; text: string; finalUrl: string } | null>;
  now: () => string;
}

const MAX_IDENTITY_READS = 4;
const MAX_PROBES = 3;

/** The company's names and domains: the name and website, plus the other names and domains it declared. */
function identityOf(deps: ReleaseNotesDeps) {
  const identity = companyIdentity({ ...deps.company, aliases: [...(deps.company.aliases ?? []), ...(deps.aliases ?? [])] });
  return { names: identity.names, aliases: identity.names.slice(1), hosts: identity.hosts, ownedDomains: deps.company.ownedDomains ?? [] };
}

const MAX_SEARCHED_DOMAINS = 3;

async function gatherHits(deps: ReleaseNotesDeps, options: { refresh?: boolean }): Promise<{ hits: RawHit[]; searched: boolean }> {
  const hits: RawHit[] = [];
  const me = identityOf(deps);
  let searched = false;
  const known = (await deps.knownHits?.().catch(() => [])) ?? [];
  for (const hit of known) hits.push({ ...hit, origin: "known" });
  // A release-notes page on the company's own domain that the scan already found settles what to offer: no search is spent unless asked for.
  const ownKnown = rankReleaseNotes(hits, { companyName: deps.company.name, aliases: me.aliases, websiteUrl: deps.company.websiteUrl, ownedDomains: me.ownedDomains, existingUrls: deps.existingCanonicalUrls }).some((candidate) => candidate.tier === "A");
  if (deps.search && (!ownKnown || options.refresh)) {
    const queries = releaseNotesQueries(deps.company.name, me.aliases);
    // The plain search, one under another name the company is known by, and one on each domain it owns.
    const settled = await Promise.allSettled([
      deps.search({ query: queries[0]!, domain: null }),
      ...(queries[2] ? [deps.search({ query: queries[2], domain: null })] : []),
      ...me.hosts.slice(0, MAX_SEARCHED_DOMAINS).map((domain) => deps.search!({ query: queries[1]!, domain })),
    ]);
    for (const result of settled) {
      if (result.status !== "fulfilled") continue;
      searched = true;
      for (const hit of result.value) hits.push({ ...hit, origin: "search" });
    }
  }
  return { hits, searched };
}

/** Looks for conventional release-notes addresses (/release-notes, /changelog, ...) and keeps the ones that load. */
async function probeConventional(deps: ReleaseNotesDeps): Promise<RawHit[]> {
  if (!deps.company.websiteUrl) return [];
  const probes = conventionalSourceUrls(deps.company.websiteUrl, "en", ["release_notes"], MAX_PROBES);
  const found = await Promise.all(probes.map(async ({ url }): Promise<RawHit | null> => {
    const page = await deps.readPage(url).catch(() => null);
    return page ? { url: page.finalUrl, title: page.title, origin: "conventional" } : null;
  }));
  return found.filter((hit): hit is RawHit => hit !== null);
}

/** The company's own words for its field, from its own pages. Undefined when no page source is wired: the built-in list applies. */
async function vocabularyOf(deps: ReleaseNotesDeps): Promise<string[] | undefined> {
  if (!deps.ownPages) return undefined;
  const pages = await deps.ownPages().catch(() => []);
  return deriveVocabulary(pages, identityOf(deps).names);
}

/**
 * Reads the top candidates. A page that is clearly about another organisation with the same name is not dropped: it is kept as a
 * look-alike, so a person can see why it was left out and take that back, and the site is remembered so it is not read again.
 */
async function checkIdentity(candidates: ReleaseNotesCandidate[], deps: ReleaseNotesDeps, vocabulary: string[] | undefined): Promise<ReleaseNotesCandidate[]> {
  const checked: ReleaseNotesCandidate[] = [];
  for (const [index, candidate] of candidates.entries()) {
    if (index >= MAX_IDENTITY_READS) { checked.push({ ...candidate, identity: "unread" }); continue; }
    const page = await deps.readPage(candidate.url).catch(() => null);
    if (!page) { checked.push({ ...candidate, identity: "unread", reasons: [...candidate.reasons, "The page could not be read just now"] }); continue; }
    const assessment = assessSourceIdentity({
      companyName: deps.company.name, aliases: identityOf(deps).aliases, tier: candidate.tier,
      linkedFromOfficial: false, reciprocal: false, title: page.title, text: page.text, nameShared: deps.company.nameShared,
      ...(vocabulary ? { vocabulary } : {}),
    });
    if (assessment.verdict === "rejected") {
      const reason = assessment.reasons.slice(-1)[0] ?? "Looks like another organisation";
      await deps.lookalikes?.remember({ url: candidate.url, reason, decidedBy: "auto" }).catch(() => undefined);
      checked.push({ ...candidate, identity: "lookalike", reasons: [...candidate.reasons.slice(0, 1), reason] });
      continue;
    }
    checked.push({ ...candidate, identity: assessment.verdict, reasons: [...candidate.reasons, ...assessment.reasons.slice(0, 2)] });
  }
  return checked;
}

export interface ProposeResult {
  workstream: DiscoveryWorkstream;
  candidates: ReleaseNotesCandidate[];
  /** True when the company already monitored its release notes, so the lane was settled with that source and nothing was searched. */
  adopted?: boolean;
  /** True when nothing was run because a proposal is already waiting for the person. */
  reused: boolean;
}

/**
 * Runs the lane for one company. A proposal already waiting is returned as it is, unless `refresh` is set,
 * so opening the page twice never spends search credits twice. No candidates is a valid outcome: the person
 * can paste an address or mark the lane as not published.
 */
export async function proposeReleaseNotes(deps: ReleaseNotesDeps, options: { origin: DiscoveryOrigin; refresh?: boolean }): Promise<ProposeResult> {
  if (deps.company.status !== "active") throw new CiValidationError("Archived companies are read-only.", "COMPANY_ARCHIVED", 409);
  const { workstream: started } = await deps.repository.ensure({ companyId: deps.company.id, lane: "release_notes", origin: options.origin, now: deps.now() });
  // A company that already monitors its release notes needs no search: record that source as the answer.
  if (["proposed", "awaiting_confirm", "stale", "failed", "snoozed"].includes(started.state)) {
    const existing = await deps.existingSource?.().catch(() => null);
    if (existing) {
      const parked = started.state === "awaiting_confirm" ? started : await deps.repository.transition(started.id, "propose", { now: deps.now(), proposal: [], detail: { adopted: true } });
      const workstream = await deps.repository.transition(parked.id, "confirm_monitor", {
        now: deps.now(), chosen: [{ sourceId: existing.id, url: existing.url, label: existing.label, entered: "existing" }], detail: { sourceId: existing.id, entered: "existing" },
      });
      return { workstream, candidates: [], adopted: true, reused: false };
    }
  }
  if (started.state === "awaiting_confirm" && !options.refresh) {
    return { workstream: started, candidates: started.proposal as ReleaseNotesCandidate[], reused: true };
  }
  try {
    const me = identityOf(deps);
    const context = { companyName: deps.company.name, aliases: me.aliases, websiteUrl: deps.company.websiteUrl, ownedDomains: me.ownedDomains, existingUrls: deps.existingCanonicalUrls };
    const remembered = (await deps.lookalikes?.list().catch(() => [])) ?? [];
    // A site decided against is not offered again (and not read again), unless it is one the company declared as its own.
    const declined = new Set(remembered.map((item) => item.host).filter((host) => !me.hosts.includes(host)));
    const allowed = (hit: RawHit) => { const host = registrableHost(hit.url); return !host || !declined.has(host); };
    const { hits: found } = await gatherHits(deps, options);
    const hits = found.filter(allowed);
    let ranked = rankReleaseNotes(hits, context);
    if (needsProbing(ranked)) ranked = rankReleaseNotes([...hits, ...(await probeConventional(deps)).filter(allowed)], context);
    const checked = await checkIdentity(ranked, deps, await vocabularyOf(deps));
    const shown = new Set(checked.map((candidate) => registrableHost(candidate.url)));
    const earlier: ReleaseNotesCandidate[] = remembered
      .filter((item) => declined.has(item.host) && !shown.has(item.host))
      .map((item) => ({ url: item.url, label: `${deps.company.name} release notes`, tier: "C", score: 0, origin: "known", reasons: [item.reason], identity: "lookalike", remembered: true }));
    const candidates = [...checked, ...earlier];
    const workstream = await deps.repository.transition(started.id, "propose", {
      now: deps.now(), proposal: candidates, detail: { found: candidates.filter((candidate) => candidate.identity !== "lookalike").length, searched: Boolean(deps.search) },
    });
    return { workstream, candidates, reused: false };
  } catch (error) {
    if (started.state === "proposed" || started.state === "awaiting_confirm" || started.state === "monitoring") {
      await deps.repository.transition(started.id, "fail", { now: deps.now(), detail: { code: "PROPOSE_FAILED" } }).catch(() => undefined);
    }
    throw error;
  }
}

/**
 * "This is another organisation": the site is remembered for this company and the candidate moves to the look-alikes in the same
 * proposal, with no new search. "This is ours after all" (restore) forgets the decision and puts it back as unconfirmed.
 */
export async function decideLookalike(
  deps: { repository: D1DiscoveryRepository; lookalikes: NonNullable<ReleaseNotesDeps["lookalikes"]>; now: () => string },
  input: { workstreamId: string; url: string; action: "reject" | "restore" },
): Promise<DiscoveryWorkstream> {
  const workstream = await deps.repository.get(input.workstreamId);
  if (!workstream || workstream.lane !== "release_notes") throw new CiValidationError("This release-notes workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
  if (workstream.state !== "awaiting_confirm") throw new CiValidationError("This workstream is not waiting for a choice.", "TRANSITION_NOT_ALLOWED", 409);
  const host = registrableHost(input.url);
  const proposal = workstream.proposal as ReleaseNotesCandidate[];
  if (!host || !proposal.some((candidate) => registrableHost(candidate.url) === host)) throw new CiValidationError("That address is not in this proposal.", "CANDIDATE_NOT_FOUND", 404);
  const reason = "Marked as another organisation by a person";
  if (input.action === "reject") await deps.lookalikes.remember({ url: input.url, reason, decidedBy: "person" });
  else await deps.lookalikes.forget(input.url);
  const next = proposal.map((candidate) => {
    if (registrableHost(candidate.url) !== host) return candidate;
    if (input.action === "reject") return { ...candidate, identity: "lookalike" as const, remembered: true, reasons: [...candidate.reasons.slice(0, 1), reason] };
    const { remembered: _remembered, ...rest } = candidate;
    return { ...rest, identity: "ambiguous" as const, reasons: [...candidate.reasons.slice(0, 1), "Put back by a person: check this is the right company"] };
  });
  return deps.repository.transition(workstream.id, "propose", { now: deps.now(), proposal: next, detail: { lookalike: input.action, host } });
}

export interface ConfirmDeps {
  repository: D1DiscoveryRepository;
  createSource: (input: { companyId: string; url: string; label: string; cadenceHours: number }) => Promise<{ id: string; url: string; label: string }>;
  /** The company's existing source at this address, when it is already monitored. */
  findSource: (companyId: string, canonicalUrl: string) => Promise<{ id: string; url: string; label: string } | null>;
  noteSource: (sourceId: string, note: string) => Promise<void>;
  now: () => string;
}

/**
 * The person picked a candidate (or pasted an address): register it, monitored monthly. An address that is
 * already monitored is accepted as the answer rather than refused, so the lane can still be closed.
 */
export async function confirmReleaseNotes(deps: ConfirmDeps, input: { workstreamId: string; url: string }): Promise<DiscoveryWorkstream> {
  const workstream = await deps.repository.get(input.workstreamId);
  if (!workstream || workstream.lane !== "release_notes") throw new CiValidationError("This release-notes workstream could not be found.", "WORKSTREAM_NOT_FOUND", 404);
  if (workstream.state !== "awaiting_confirm") throw new CiValidationError("This workstream is not waiting for a choice.", "TRANSITION_NOT_ALLOWED", 409);
  const canonicalUrl = normalizePublicUrl(input.url);
  const proposed = (workstream.proposal as ReleaseNotesCandidate[]).find((candidate) => candidate.url === canonicalUrl || candidate.url === input.url);
  const label = proposed?.label ?? "Release notes";
  let source = await deps.findSource(workstream.companyId, canonicalUrl);
  if (!source) {
    source = await deps.createSource({ companyId: workstream.companyId, url: canonicalUrl, label, cadenceHours: RELEASE_NOTES_CADENCE_HOURS });
    await deps.noteSource(source.id, `Confirmed in content discovery${proposed ? ` · ${proposed.reasons.slice(0, 2).join("; ")}` : " · address entered by hand"}`.slice(0, 500));
  }
  return deps.repository.transition(workstream.id, "confirm_monitor", {
    now: deps.now(), chosen: [{ sourceId: source.id, url: source.url, label: source.label, entered: proposed ? "proposed" : "manual" }],
    detail: { sourceId: source.id, entered: proposed ? "proposed" : "manual" },
  });
}
