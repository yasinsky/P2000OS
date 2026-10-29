import type { MappedEntry } from "./capture-transport";
import {
  clampSnippet,
  DOC_LIMITS,
  normalizeNodeUrl,
  relatedHostVerdict,
  type Completeness,
  type NodeKind,
  type RelatedHostContext,
  type StructureNode,
  type StructureSource,
} from "./domain";

/** Snapshot construction, completeness verdict, diff and deterministic candidate scoring. Pure. */

export interface RawStructureEntry extends MappedEntry {
  snippet?: string | null;
}

export interface BuildSnapshotInput {
  snapshotId: string;
  rootUrl: string;
  entries: RawStructureEntry[];
  related: RelatedHostContext;
  id: () => string;
  limits?: { maxNodes?: number; maxDepth?: number };
}

export interface BuiltStructure {
  nodes: StructureNode[];
  droppedOffDomain: string[];
  droppedInvalid: string[];
  droppedDepth: number;
  truncated: boolean;
  /** Entries without a usable title, counted before any fallback title is derived. */
  untitledCount: number;
  entryCount: number;
}

const pathSegments = (url: string) => new URL(url).pathname.split("/").filter(Boolean);

function humanize(segment: string | undefined, fallback: string) {
  if (!segment) return fallback;
  const text = decodeURIComponent(segment).replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : fallback;
}

export function buildStructureNodes(input: BuildSnapshotInput): BuiltStructure {
  const maxNodes = input.limits?.maxNodes ?? DOC_LIMITS.maxNodes;
  const maxDepth = input.limits?.maxDepth ?? DOC_LIMITS.maxDepth;
  const rootUrl = normalizeNodeUrl(input.rootUrl);
  const rootSegments = pathSegments(rootUrl);
  const rootHost = new URL(rootUrl).hostname;
  const droppedOffDomain: string[] = [];
  const droppedInvalid: string[] = [];
  let droppedDepth = 0;
  let untitledCount = 0;
  const seen = new Map<string, { entry: RawStructureEntry; relative: string[] }>();
  seen.set(rootUrl, { entry: input.entries.find((e) => safeNormalize(e.url) === rootUrl) ?? { url: rootUrl }, relative: [] });

  for (const entry of input.entries) {
    const normalized = safeNormalize(entry.url);
    if (!normalized) { droppedInvalid.push(entry.url); continue; }
    if (seen.has(normalized)) continue;
    if (!relatedHostVerdict(new URL(normalized).hostname, input.related).related) { droppedOffDomain.push(normalized); continue; }
    const segments = pathSegments(normalized);
    const underRoot = new URL(normalized).hostname === rootHost
      && rootSegments.every((segment, index) => segments[index] === segment);
    const relative = underRoot ? segments.slice(rootSegments.length) : segments;
    if (relative.length === 0 || relative.length > maxDepth) { droppedDepth += 1; continue; }
    if (!entry.title?.trim()) untitledCount += 1;
    seen.set(normalized, { entry, relative });
  }

  const ordered = [...seen.entries()];
  const truncated = ordered.length > maxNodes;
  const kept = ordered.slice(0, maxNodes);
  const nodeByUrl = new Map<string, StructureNode>();
  const nodes: StructureNode[] = [];
  const keptUrls = new Set(kept.map(([url]) => url));

  for (const [url, { entry, relative }] of kept) {
    const depth = Math.min(relative.length, 2) as 0 | 1 | 2;
    let parentNodeId: string | null = null;
    if (url !== rootUrl) {
      parentNodeId = nodeByUrl.get(rootUrl)?.id ?? null;
      for (let length = relative.length - 1; length >= 1; length -= 1) {
        const ancestor = [...keptUrls].find((candidate) => candidate !== rootUrl && sameAncestor(candidate, url, rootSegments, length));
        if (ancestor && nodeByUrl.has(ancestor)) { parentNodeId = nodeByUrl.get(ancestor)!.id; break; }
      }
    }
    const title = entry.title?.trim() || humanize(relative.at(-1), new URL(url).hostname);
    const node: StructureNode = {
      id: input.id(), snapshotId: input.snapshotId, normalizedUrl: url, title, parentNodeId, depth,
      kind: "link", snippet: clampSnippet(entry.snippet ?? entry.description), lastModified: entry.lastModified ?? null, navPath: title,
    };
    nodeByUrl.set(url, node);
    nodes.push(node);
  }

  // Order matters: ancestors precede descendants only when URL depth sorts them; resolve nav paths afterwards.
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childCount = new Map<string, number>();
  for (const node of nodes) if (node.parentNodeId) childCount.set(node.parentNodeId, (childCount.get(node.parentNodeId) ?? 0) + 1);
  for (const node of nodes) {
    const chain: string[] = [];
    for (let cursor: StructureNode | undefined = node, guard = 0; cursor && guard < 4; cursor = cursor.parentNodeId ? byId.get(cursor.parentNodeId) : undefined, guard += 1) chain.unshift(cursor.title);
    node.navPath = chain.join(" > ");
    const hasChildren = (childCount.get(node.id) ?? 0) > 0;
    node.kind = node.depth === 0 ? "category" : hasChildren ? (node.depth === 1 ? "category" : "section") : node.depth === 2 || node.snippet ? "article" : "link";
  }
  return { nodes, droppedOffDomain, droppedInvalid, droppedDepth, truncated, untitledCount, entryCount: input.entries.length };
}

function safeNormalize(url: string) {
  try { return normalizeNodeUrl(url); } catch { return null; }
}

function sameAncestor(candidate: string, url: string, rootSegments: string[], relativeLength: number) {
  const target = pathSegments(url).slice(0, rootSegments.length + relativeLength);
  const cand = pathSegments(candidate);
  return new URL(candidate).hostname === new URL(url).hostname && cand.length === target.length && cand.every((segment, index) => segment === target[index]);
}

export interface CompletenessVerdict { completeness: Completeness; reason: string }

export function assessCompleteness(built: BuiltStructure, options: { blocked?: string } = {}): CompletenessVerdict {
  if (options.blocked) return { completeness: "blocked", reason: options.blocked };
  const nonRoot = built.nodes.filter((node) => node.depth > 0);
  if (nonRoot.length < DOC_LIMITS.minUsableNodes) {
    return { completeness: "insufficient", reason: `Only ${nonRoot.length} same-domain pages were found; at least ${DOC_LIMITS.minUsableNodes} are needed.` };
  }
  if (built.untitledCount > built.entryCount / 2) {
    return { completeness: "insufficient", reason: "More than half of the pages have no title." };
  }
  if (nonRoot.every((node) => node.depth === 1)) {
    return { completeness: "insufficient", reason: "The map is a single flat list with no hierarchy." };
  }
  if (built.truncated) return { completeness: "truncated", reason: `The map was capped at ${DOC_LIMITS.maxNodes} pages.` };
  return { completeness: "complete", reason: "The map has enough pages and hierarchy." };
}

// --- Diff -----------------------------------------------------------------------

export interface SnapshotDiff {
  added: StructureNode[];
  removed: StructureNode[];
  retitled: Array<{ node: StructureNode; previousTitle: string }>;
  moved: Array<{ node: StructureNode; previousNavPath: string }>;
  modified: Array<{ node: StructureNode; previousLastModified: string | null }>;
  isEmpty: boolean;
}

export function diffSnapshots(previous: StructureNode[], next: StructureNode[]): SnapshotDiff {
  const before = new Map(previous.map((node) => [node.normalizedUrl, node]));
  const after = new Map(next.map((node) => [node.normalizedUrl, node]));
  const diff: SnapshotDiff = { added: [], removed: [], retitled: [], moved: [], modified: [], isEmpty: true };
  for (const node of next) {
    const old = before.get(node.normalizedUrl);
    if (!old) { diff.added.push(node); continue; }
    if (old.title !== node.title) diff.retitled.push({ node, previousTitle: old.title });
    if (old.navPath.split(" > ").slice(0, -1).join(" > ") !== node.navPath.split(" > ").slice(0, -1).join(" > ")) diff.moved.push({ node, previousNavPath: old.navPath });
    if (old.lastModified !== node.lastModified && node.lastModified) diff.modified.push({ node, previousLastModified: old.lastModified });
  }
  for (const node of previous) if (!after.has(node.normalizedUrl)) diff.removed.push(node);
  diff.isEmpty = !(diff.added.length || diff.removed.length || diff.retitled.length || diff.moved.length || diff.modified.length);
  return diff;
}

// --- Deterministic candidate scoring ---------------------------------------------

const DOC_PATH = /(docs?|documentation|help|support|guide|how-?to|manual|article|kb|knowledge|learn|process|configure|setup|admin)/i;
const RELEASE_PATH = /(release|changelog|what'?s-?new|updates?)/i;
const EXCLUDED = /(log-?in|sign-?(in|up)|account|contact|privacy|terms|cookie|careers?|jobs|status|unsubscribe|cart|checkout)/i;

export interface CandidateScore {
  nodeId: string;
  url: string;
  eligible: boolean;
  score: number;
  parts: { sourceClass: number; sameCompany: number; access: number; recency: number; uniqueness: number; pmmRelevance: number };
  matchedTerms: string[];
  whySelected: string;
}

export function scoreCandidates(
  nodes: StructureNode[],
  options: { taxonomyTerms: string[]; now: Date },
): CandidateScore[] {
  const titles = new Map<string, number>();
  for (const node of nodes) titles.set(node.title.toLowerCase(), (titles.get(node.title.toLowerCase()) ?? 0) + 1);
  const terms = [...new Set(options.taxonomyTerms.map((term) => term.trim().toLowerCase()).filter((term) => term.length >= 3))];
  return nodes.map((node) => {
    const path = new URL(node.normalizedUrl).pathname;
    const eligible = node.depth > 0 && node.kind !== "category" && !EXCLUDED.test(path) && !EXCLUDED.test(node.title);
    const haystack = `${node.title} ${node.snippet} ${node.navPath}`.toLowerCase();
    const matchedTerms = terms.filter((term) => haystack.includes(term));
    const age = node.lastModified ? (options.now.getTime() - Date.parse(node.lastModified)) / 86_400_000 : NaN;
    const parts = {
      sourceClass: DOC_PATH.test(path) || RELEASE_PATH.test(path) ? 25 : 8,
      sameCompany: 15,
      access: node.kind === "article" ? 15 : node.kind === "section" ? 10 : 5,
      recency: Number.isFinite(age) ? (age <= 365 ? 15 : 7) : 5,
      uniqueness: (titles.get(node.title.toLowerCase()) ?? 1) === 1 ? 10 : 0,
      pmmRelevance: Math.min(20, matchedTerms.length * 5),
    };
    const score = eligible ? Object.values(parts).reduce((sum, value) => sum + value, 0) : 0;
    return {
      nodeId: node.id, url: node.normalizedUrl, eligible, score, parts, matchedTerms,
      whySelected: eligible
        ? `Deterministic: ${node.kind} "${node.title}" under ${node.navPath}${matchedTerms.length ? `; matches ${matchedTerms.slice(0, 4).join(", ")}` : ""}.`
        : "Not eligible for collection.",
    };
  }).sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
}

/** Keyword-overlap candidates first; when nothing overlaps, the best eligible pages. */
export function pickDeterministicCandidates(scores: CandidateScore[], limit: number = DOC_LIMITS.maxCandidatesPerLoop): CandidateScore[] {
  const eligible = scores.filter((score) => score.eligible);
  const matching = eligible.filter((score) => score.matchedTerms.length > 0);
  return (matching.length ? matching : eligible).slice(0, limit);
}

export type { NodeKind, StructureSource };
