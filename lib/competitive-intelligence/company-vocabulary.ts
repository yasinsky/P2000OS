/**
 * The words that say a page is about this company's field, taken from the company's own pages rather than a fixed list.
 * A fixed financial-reporting list would call every non-finance company's own page "off topic". Pure and deterministic:
 * the most repeated distinctive words and word pairs of the company's own site, minus its names and everyday words.
 */

const STOP = new Set((
  "a about after again all also an and any are as at be been but by can cannot could do does for from get got has have how i if in into is it its just like make more most my new no not of on one or our out over so some such than that the their them then there these they this to up us use used using was we were what when where which who why will with you your " +
  "home page contact privacy policy terms cookies cookie login log sign signup careers career blog news press resources resource learn more read book demo request pricing price free trial start started support help products product solutions solution platform services service company customers customer partners partner events webinar webinars " +
  "release notes changelog update updates" ).split(/\s+/));

const MAX_TERMS = 12;
const MIN_COUNT = 2;

function words(text: string): string[] {
  return text.toLowerCase().replace(/https?:\/\/\S+/g, " ").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export function deriveVocabulary(pages: ReadonlyArray<{ title: string; text: string }>, names: readonly string[]): string[] {
  const own = new Set(names.flatMap((name) => words(name)));
  const counts = new Map<string, number>();
  const bump = (term: string, by: number) => counts.set(term, (counts.get(term) ?? 0) + by);
  for (const page of pages) {
    // The title and the first part of the page say what the company does; later text is footers and menus.
    for (const [text, weight] of [[page.title, 3], [page.text.slice(0, 6000), 1]] as const) {
      const tokens = words(text);
      const usable = (word: string) => word.length >= 4 && !STOP.has(word) && !own.has(word) && !/^\d+$/.test(word);
      for (const word of tokens) if (usable(word)) bump(word, weight);
      for (let index = 0; index < tokens.length - 1; index += 1) {
        if (usable(tokens[index]!) && usable(tokens[index + 1]!)) bump(`${tokens[index]} ${tokens[index + 1]}`, weight);
      }
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= MIN_COUNT)
    // A pair outranks its words: it is more specific, so it is a better signal that a page is about the same thing.
    .sort((a, b) => (b[0].includes(" ") ? 1 : 0) - (a[0].includes(" ") ? 1 : 0) || b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_TERMS)
    .map(([term]) => term);
}
