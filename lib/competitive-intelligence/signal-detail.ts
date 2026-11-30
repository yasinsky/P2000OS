/**
 * Does a proposed signal say something its already-accepted counterpart does not? A rewording,
 * a shorter version or a reordering adds nothing and is folded into the accepted signal. Only
 * added specifics earn a review: a number or date, a name (tier, partner, product, country),
 * or a geography, time or event relation whose value the accepted statement lacks. Pure.
 */

const WORD = /[\p{L}\p{N}][\p{L}\p{N}$%.'’-]*/gu;
const clean = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}%$]+/gu, "");

interface Token { key: string; entity: boolean; numeric: boolean }

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let index = 0;
  for (const match of text.matchAll(WORD)) {
    const raw = match[0];
    const key = clean(raw);
    if (!key) continue;
    const numeric = /\d/.test(key);
    // A capital after the first word names something (a tier, a partner, a country); so do all-caps acronyms.
    const entity = numeric || (index > 0 && /^\p{Lu}/u.test(raw)) || (raw.length > 1 && raw === raw.toUpperCase() && /\p{L}/u.test(raw));
    out.push({ key, entity, numeric });
    index += 1;
  }
  return out;
}

const singular = (key: string) => (key.length > 3 && key.endsWith("s") && !key.endsWith("ss") ? key.slice(0, -1) : key);

export interface SignalRelationValue { relationType: string; value: string }

const DETAIL_RELATIONS = new Set(["geography", "time_context", "event"]);

/** The specifics a proposal adds to the accepted statement; empty when it only rewords or narrows. */
export function addedDetail(accepted: string, proposed: string, relations: SignalRelationValue[] = []): string[] {
  const known = new Set(tokens(accepted).map((token) => singular(token.key)));
  const added = new Set<string>();
  for (const token of tokens(proposed)) {
    if ((token.entity || token.numeric) && !known.has(singular(token.key))) added.add(token.key);
  }
  const acceptedText = accepted.toLowerCase();
  for (const relation of relations) {
    if (!DETAIL_RELATIONS.has(relation.relationType)) continue;
    const value = relation.value.trim().toLowerCase();
    if (value && !acceptedText.includes(value)) added.add(value);
  }
  return [...added];
}

/** Share of the proposal's content words that the accepted statement already uses. */
export function sharedShare(accepted: string, proposed: string) {
  const stop = new Set("the and for with that this from are its can has have you your their into by to of in on at as or a an is be it".split(" "));
  const content = (text: string) => new Set(tokens(text).map((token) => singular(token.key)).filter((key) => key.length > 2 && !stop.has(key)));
  const a = content(accepted);
  const b = content(proposed);
  if (!b.size) return 0;
  let shared = 0;
  for (const word of b) if (a.has(word)) shared += 1;
  return shared / b.size;
}

/** A proposal that restates an accepted signal and adds no specifics is not worth a person's time. */
export const RESTATEMENT_MIN_SHARE = 0.6;
