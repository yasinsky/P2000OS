// Word-level diff for showing what an incoming sentence changes against an existing one.

export type DiffPart = { text: string; kind: "same" | "added" | "removed" };

const split = (text: string) => text.match(/\S+|\s+/g) ?? [];
const key = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** LCS over words, so reordered or reworded sentences still show what was kept. */
export function diffWords(before: string, after: string): { before: DiffPart[]; after: DiffPart[] } {
  const a = split(before).filter((part) => /\S/.test(part));
  const b = split(after).filter((part) => /\S/.test(part));
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i][j] = key(a[i]) === key(b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const left: DiffPart[] = [];
  const right: DiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (key(a[i]) === key(b[j])) { left.push({ text: a[i], kind: "same" }); right.push({ text: b[j], kind: "same" }); i += 1; j += 1; }
    else if (table[i + 1][j] >= table[i][j + 1]) { left.push({ text: a[i], kind: "removed" }); i += 1; }
    else { right.push({ text: b[j], kind: "added" }); j += 1; }
  }
  for (; i < a.length; i += 1) left.push({ text: a[i], kind: "removed" });
  for (; j < b.length; j += 1) right.push({ text: b[j], kind: "added" });
  return { before: merge(left), after: merge(right) };
}

function merge(parts: DiffPart[]): DiffPart[] {
  const merged: DiffPart[] = [];
  for (const part of parts) {
    const last = merged[merged.length - 1];
    if (last && last.kind === part.kind) last.text += ` ${part.text}`;
    else merged.push({ ...part });
  }
  return merged;
}

// --- Wording materiality -------------------------------------------------------
// Decides whether two statements that make the same claim differ only in wording. Deliberately
// conservative: anything it cannot show to be cosmetic is "changed" and goes to a person.

const FUNCTION_WORDS = new Set((
  "a an the this that these those it its is are was were be been being am do does did has have had having " +
  "of with for to in on at by from into onto over under about as and or but so than then also both either " +
  "which who whom whose where when while their they them our we us you your he she his her i me my"
).split(" "));

/** Words that flip or bound a claim. Never cosmetic, even though they are short. */
const CLAIM_WORDS = new Set(["not", "no", "never", "without", "cannot", "none", "only", "all", "any", "every", "each", "most", "some", "less", "more", "over", "under", "before", "after", "since", "until"]);

function stem(token: string) {
  let word = key(token);
  if (/\d/.test(word) || word.length <= 3) return word;
  if (word.endsWith("ies") && word.length > 4) word = `${word.slice(0, -3)}y`;
  else if (word.endsWith("ing") && word.length > 5) word = word.slice(0, -3);
  else if (word.endsWith("ed") && word.length > 4) word = word.slice(0, -2);
  else if (word.endsWith("es") && word.length > 4) word = word.slice(0, -2);
  else if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) word = word.slice(0, -1);
  return word.endsWith("e") && word.length > 3 ? word.slice(0, -1) : word;
}

interface MeaningToken { stem: string; text: string; entity: boolean }

function meaningTokens(text: string): MeaningToken[] {
  const words = text.match(/\S+/g) ?? [];
  const tokens: MeaningToken[] = [];
  words.forEach((word, index) => {
    const base = key(word);
    if (!base) return;
    const claim = CLAIM_WORDS.has(base);
    if (FUNCTION_WORDS.has(base) && !claim) return;
    // Mid-sentence capitals and anything with a digit name a thing (product, partner, number).
    const entity = /\d/.test(word) || (index > 0 && /\p{Lu}/u.test(word.replace(/^[^\p{L}\p{N}]+/u, "").charAt(0)));
    tokens.push({ stem: claim ? base : stem(word), text: word.replace(/^[^\p{L}\p{N}$€£]+|[^\p{L}\p{N}%]+$/gu, ""), entity });
  });
  return tokens;
}

export type WordingVerdict = {
  /** same: identical after case and punctuation. reworded: same claim, different words. changed: needs a person. */
  verdict: "same" | "reworded" | "changed";
  /** The words that carry the difference (empty unless changed). */
  moved: string[];
};

export function wordingMateriality(before: string, after: string): WordingVerdict {
  const { before: left, after: right } = diffWords(before, after);
  if (![...left, ...right].some((part) => part.kind !== "same")) return { verdict: "same", moved: [] };
  const a = meaningTokens(before);
  const b = meaningTokens(after);
  const count = (tokens: MeaningToken[]) => {
    const map = new Map<string, number>();
    for (const token of tokens) map.set(token.stem, (map.get(token.stem) ?? 0) + 1);
    return map;
  };
  const inA = count(a);
  const inB = count(b);
  const moved = [
    ...a.filter((token) => (inB.get(token.stem) ?? 0) < (inA.get(token.stem) ?? 0)),
    ...b.filter((token) => (inA.get(token.stem) ?? 0) < (inB.get(token.stem) ?? 0)),
  ].map((token) => token.text);
  if (moved.length) return { verdict: "changed", moved: [...new Set(moved)] };
  // Same words in a different order is cosmetic unless the things named swap places
  // ("A acquired B" vs "B acquired A").
  const order = (tokens: MeaningToken[]) => tokens.filter((token) => token.entity).map((token) => token.stem).join("|");
  if (order(a) !== order(b)) return { verdict: "changed", moved: a.filter((token) => token.entity).map((token) => token.text) };
  return { verdict: "reworded", moved: [] };
}
