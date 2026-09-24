// Email Intake Step 5: the same message forwarded twice arrives as two records
// with different parse quality (the Tangelo pair: one processed at 97%, one in
// review at 65%). Exact-fingerprint matching only catches byte-identical
// resends, so this groups the near-identical ones too -- by linking them to one
// canonical email. Nothing is ever deleted; a copy keeps its own preserved
// source and can always be opened.
export type DuplicateCandidate = {
  id: string;
  subject: string | null;
  senderEmailNormalized: string | null;
  bodyText: string | null;
  receivedAt: string;
  overallConfidence: number;
  parsingStatus: string;
  duplicateOfEmailId: string | null;
};

export type DuplicateLink = {
  canonicalEmailId: string;
  similarity: number;
  kind: "exact" | "near";
};

export const NEAR_DUPLICATE_THRESHOLD = 0.82;
const SHINGLE_SIZE = 5;
const MIN_TOKENS_FOR_SHINGLING = 20;

// Quoted-reply markers, per-recipient tokens and whitespace differ between two
// forwards of the same message; the sender's words do not.
export function normalizeBodyForComparison(bodyText: string | null): string {
  if (!bodyText) return "";
  return bodyText
    .replace(/^[>\s]+/gm, " ")
    .replace(/https?:\/\/\S+/g, " url ")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " email ")
    .replace(/\d+/g, " ")
    .toLowerCase()
    .replace(/[^a-z\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function bodyShingles(normalizedBody: string, size = SHINGLE_SIZE): Set<string> {
  const words = normalizedBody.split(" ").filter(Boolean);
  const shingles = new Set<string>();
  if (words.length < size) {
    if (words.length) shingles.add(words.join(" "));
    return shingles;
  }
  for (let index = 0; index + size <= words.length; index += 1) {
    shingles.add(words.slice(index, index + size).join(" "));
  }
  return shingles;
}

export function jaccardSimilarity(left: Set<string>, right: Set<string>): number {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  for (const value of smaller) if (larger.has(value)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function normalizedSubject(subject: string | null): string {
  return (subject ?? "")
    .toLowerCase()
    .replace(/^\s*(re|fwd|fw|tr|vs)\s*:\s*/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const STATUS_RANK: Record<string, number> = {
  processed: 3, needs_review: 2, duplicate: 1, failed: 0, quarantined: 0,
};

// The copy the user should read: the best parse wins, then the higher
// confidence, then the earliest arrival. Deliberately not "oldest first" --
// a later forward that parsed cleanly is the more useful record.
function preferAsCanonical(a: DuplicateCandidate, b: DuplicateCandidate): DuplicateCandidate {
  const rankA = STATUS_RANK[a.parsingStatus] ?? 0;
  const rankB = STATUS_RANK[b.parsingStatus] ?? 0;
  if (rankA !== rankB) return rankA > rankB ? a : b;
  if (a.overallConfidence !== b.overallConfidence) return a.overallConfidence > b.overallConfidence ? a : b;
  const timeA = Date.parse(a.receivedAt);
  const timeB = Date.parse(b.receivedAt);
  if (timeA !== timeB) return timeA < timeB ? a : b;
  return a.id <= b.id ? a : b;
}

// Only compare messages that share a sender or a subject. Without this the
// queue would be an all-pairs body comparison on every page load.
function blockingKeys(candidate: DuplicateCandidate): string[] {
  const keys: string[] = [];
  if (candidate.senderEmailNormalized) keys.push(`sender:${candidate.senderEmailNormalized.toLowerCase()}`);
  const subject = normalizedSubject(candidate.subject);
  if (subject.length >= 8) keys.push(`subject:${subject}`);
  return keys;
}

export function detectDuplicateLinks(
  candidates: DuplicateCandidate[],
  threshold = NEAR_DUPLICATE_THRESHOLD,
): Map<string, DuplicateLink> {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const shinglesById = new Map<string, Set<string>>();
  const tokenCountById = new Map<string, number>();
  for (const candidate of candidates) {
    const normalized = normalizeBodyForComparison(candidate.bodyText);
    shinglesById.set(candidate.id, bodyShingles(normalized));
    tokenCountById.set(candidate.id, normalized ? normalized.split(" ").length : 0);
  }

  // Union-find over the comparison graph so three copies collapse to one group.
  const parent = new Map<string, string>(candidates.map((candidate) => [candidate.id, candidate.id]));
  const find = (id: string): string => {
    let current = id;
    while (parent.get(current) !== current) current = parent.get(current)!;
    let walk = id;
    while (parent.get(walk) !== walk) {
      const next = parent.get(walk)!;
      parent.set(walk, current);
      walk = next;
    }
    return current;
  };
  const union = (a: string, b: string) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };

  const pairSimilarity = new Map<string, number>();
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  // Exact links the processor already recorded stay authoritative.
  for (const candidate of candidates) {
    if (candidate.duplicateOfEmailId && byId.has(candidate.duplicateOfEmailId)) {
      union(candidate.id, candidate.duplicateOfEmailId);
      pairSimilarity.set(pairKey(candidate.id, candidate.duplicateOfEmailId), 1);
    }
  }

  const blocks = new Map<string, string[]>();
  for (const candidate of candidates) {
    for (const key of blockingKeys(candidate)) {
      const bucket = blocks.get(key);
      if (bucket) bucket.push(candidate.id);
      else blocks.set(key, [candidate.id]);
    }
  }

  for (const bucket of blocks.values()) {
    for (let i = 0; i < bucket.length; i += 1) {
      for (let j = i + 1; j < bucket.length; j += 1) {
        const key = pairKey(bucket[i], bucket[j]);
        if (pairSimilarity.has(key)) continue;
        if ((tokenCountById.get(bucket[i]) ?? 0) < MIN_TOKENS_FOR_SHINGLING) continue;
        if ((tokenCountById.get(bucket[j]) ?? 0) < MIN_TOKENS_FOR_SHINGLING) continue;
        const similarity = jaccardSimilarity(shinglesById.get(bucket[i])!, shinglesById.get(bucket[j])!);
        if (similarity < threshold) continue;
        pairSimilarity.set(key, similarity);
        union(bucket[i], bucket[j]);
      }
    }
  }

  const groups = new Map<string, DuplicateCandidate[]>();
  for (const candidate of candidates) {
    const root = find(candidate.id);
    const group = groups.get(root);
    if (group) group.push(candidate);
    else groups.set(root, [candidate]);
  }

  const links = new Map<string, DuplicateLink>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const canonical = group.reduce(preferAsCanonical);
    for (const member of group) {
      if (member.id === canonical.id) continue;
      const similarity = pairSimilarity.get(pairKey(member.id, canonical.id))
        ?? jaccardSimilarity(shinglesById.get(member.id)!, shinglesById.get(canonical.id)!);
      links.set(member.id, {
        canonicalEmailId: canonical.id,
        similarity,
        kind: similarity >= 0.999 ? "exact" : "near",
      });
    }
  }
  return links;
}
