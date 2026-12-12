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
    // A capital that only opens a sentence or a quotation ("...notice: 'This content...'") names nothing.
    const opensClause = /(^|[.!?:;"'“‘(\[]\s*)$/u.test(text.slice(0, match.index ?? 0));
    const entity = numeric || (index > 0 && !opensClause && /^\p{Lu}/u.test(raw)) || (raw.length > 1 && raw === raw.toUpperCase() && /\p{L}/u.test(raw));
    out.push({ key, entity, numeric });
    index += 1;
  }
  return out;
}

/** Legal-form suffixes name nobody new: "Workiva Inc." says no more than "Workiva". */
const LEGAL_SUFFIXES = new Set("inc incorporated ltd limited llc llp plc corp corporation co company ab ag gmbh sa sas nv bv oy oyj as asa se kg srl spa pty".split(" "));

/** Generic labels for where a page says something; "Knowledge Base pages" is the same place as "documentation". */
const GENERIC_NAMES = new Set("knowledge base help center centre documentation docs page pages notice article articles section site website portal support".split(" "));

const singular = (key: string) => (key.length > 3 && key.endsWith("s") && !key.endsWith("ss") ? key.slice(0, -1) : key);

export interface SignalRelationValue { relationType: string; value: string }

const DETAIL_RELATIONS = new Set(["geography", "time_context", "event"]);

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/**
 * Does the accepted text already carry a relation value, however it is spelled? "2024-05-29" is covered by
 * "May 29, 2024", and "Sweden" by "Swedish". Only a value that is genuinely missing counts as detail.
 */
function valueCovered(acceptedText: string, value: string) {
  if (acceptedText.includes(value)) return true;
  const date = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value);
  if (date) {
    const [, year, month, day] = date;
    const name = MONTH_NAMES[Number(month) - 1];
    const words = acceptedText.replace(/[,.]/g, " ").split(/\s+/);
    const hasMonth = Boolean(name) && words.some((word) => word === name || word === name.slice(0, 3));
    return acceptedText.includes(year) && hasMonth && (!day || words.includes(String(Number(day))) || words.includes(day));
  }
  const parts = value.split(/[^\p{L}\p{N}]+/u).filter((part) => part.length >= 4);
  return parts.length > 0 && parts.every((part) => acceptedText.includes(part.slice(0, 4)));
}

/**
 * "…is listed on Lucanet's LinkedIn as CRO" says where it was seen, not something new. Only attribution wording is
 * removed, so a claim about LinkedIn itself (an integration, a campaign) keeps the name.
 */
const SEEN_ON_LINKEDIN = /\b(?:(?:listed|shown|named|described|identified|stated|says|states|posted)\s+on\s+(?:[\p{L}\p{N}.-]+['’]s?\s+)?|on\s+[\p{L}\p{N}.-]+['’]s?\s+)LinkedIn(?:\s+(?:company\s+)?(?:page|profile))?/giu;

/** The specifics a proposal adds to the accepted statement; empty when it only rewords or narrows. */
export function addedDetail(accepted: string, proposed: string, relations: SignalRelationValue[] = []): string[] {
  const known = new Set(tokens(accepted).map((token) => singular(token.key)));
  const added = new Set<string>();
  for (const token of tokens(proposed.replace(SEEN_ON_LINKEDIN, ""))) {
    if (!token.numeric && (LEGAL_SUFFIXES.has(token.key) || GENERIC_NAMES.has(token.key))) continue;
    if ((token.entity || token.numeric) && !known.has(singular(token.key))) added.add(token.key);
  }
  const acceptedText = accepted.toLowerCase();
  for (const relation of relations) {
    if (!DETAIL_RELATIONS.has(relation.relationType)) continue;
    const value = relation.value.trim().toLowerCase();
    if (value && !valueCovered(acceptedText, value)) added.add(value);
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
