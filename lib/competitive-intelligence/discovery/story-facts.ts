/**
 * Customer-story facts (pure). Reads a collected story's address, title and text for who the customer is, what
 * industry the story puts it in, and the results it states. It is deterministic and says only what the text
 * says: an industry that is not named is "not stated", and a result is the story's own sentence, not a claim
 * checked here. No model is called.
 */

export interface StoryFacts {
  customer: string | null;
  industry: string | null;
  /** The words that put the story in that industry, for a person to judge. */
  industryEvidence: string[];
  /** Sentences that state a figure, trimmed. At most three. */
  results: string[];
}

const GENERIC_SLUG = new Set(["case", "study", "studies", "customer", "customers", "story", "stories", "success", "how", "with", "and", "the", "a", "an", "of", "for", "to", "in", "at", "by", "from", "pdf", "html", "index"]);
const SMALL_WORDS = new Set(["and", "of", "the", "for", "de", "van", "von"]);

const titleCase = (words: string[]) => words.map((word, index) => (index > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(" ");

/** The last address segment as a name: "acme-bank" gives "Acme Bank". Null when it is a headline, an id or generic. */
export function customerFromAddress(url: string, companyName: string): string | null {
  let last = "";
  try { last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? ""); } catch { return null; }
  const words = last.replace(/\.[a-z0-9]{2,4}$/i, "").toLowerCase().split(/[-_\s]+/).filter(Boolean).filter((word) => !GENERIC_SLUG.has(word) && !/^\d+$/.test(word));
  if (!words.length || words.length > 3) return null;
  const name = titleCase(words);
  return name.toLowerCase() === companyName.trim().toLowerCase() ? null : name;
}

const RESULT_VERBS = "cuts?|reduces?|saves?|boosts?|improves?|speeds?|accelerates?|streamlines?|automates?|standardi[sz]es?|achieves?|uses?|chooses?|selects?|trusts?|migrates?|moves?|transforms?|scales?|gains?|increases?|wins?|replaces?|unifies?|simplifies?|eliminates?|delivers?|drives?|powers?|builds?|goes|cut|reduced|saved|boosted|improved|doubles?|halves?|shortens?|lowers?|grows?|gets?|brings?|turns?";
const NAME = "[A-Z][\\w&.'’-]*(?:\\s+(?:of|and|&|de|van|von|the)?\\s*[A-Z][\\w&.'’-]*){0,3}";
const FROM_TITLE: RegExp[] = [
  new RegExp(`^(?:[Hh]ow\\s+)?(${NAME})\\s+(?:${RESULT_VERBS})\\b`),
  /^(?:case study|customer story|success story)\s*[:\-–—|]\s*([^|:\-–—]+)/i,
  /^([^|:\-–—]+?)\s*[|:\-–—]\s*(?:case study|customer story|success story)/i,
];

/** A customer name from a story title such as "How Acme Bank cuts its close from 12 days to 5". */
export function customerFromTitle(title: string, companyName: string): string | null {
  const clean = title.replace(/\s+/g, " ").trim();
  for (const pattern of FROM_TITLE) {
    const found = pattern.exec(clean)?.[1]?.trim();
    if (found && found.length >= 2 && found.length <= 50 && found.toLowerCase() !== companyName.trim().toLowerCase() && !/^(the|this|how|why|what|our|case|customer)\b/i.test(found)) return found;
  }
  return null;
}

/** Industries and the words that name them. A word counts once; a hit in the title counts for more. */
export const INDUSTRIES: Array<{ label: string; words: RegExp[] }> = [
  { label: "Banking and financial services", words: [/\bbank(s|ing)?\b/i, /\bfinancial services\b/i, /\bwealth\b/i, /\basset management\b/i, /\bcredit union\b/i, /\bfintech\b/i, /\bpayments?\b/i] },
  { label: "Insurance", words: [/\binsur(ance|er|ers)\b/i, /\bunderwrit/i, /\breinsur/i] },
  { label: "Healthcare and life sciences", words: [/\bhealth ?care\b/i, /\bhospital/i, /\bpharma/i, /\blife sciences?\b/i, /\bclinical\b/i, /\bbiotech/i, /\bmedical\b/i] },
  { label: "Manufacturing and industrial", words: [/\bmanufactur/i, /\bindustrial\b/i, /\bfactory\b/i, /\bautomotive\b/i, /\bchemicals?\b/i, /\bmaterials\b/i] },
  { label: "Retail and consumer", words: [/\bretail/i, /\be-?commerce\b/i, /\bconsumer goods\b/i, /\bfmcg\b/i, /\bgrocery\b/i, /\bfashion\b/i] },
  { label: "Technology and software", words: [/\bsoftware\b/i, /\bsaas\b/i, /\btechnology company\b/i, /\bcloud\b/i, /\bsemiconductor/i] },
  { label: "Energy and utilities", words: [/\benergy\b/i, /\butilit(y|ies)\b/i, /\boil and gas\b/i, /\brenewable/i, /\bpower (company|grid)\b/i] },
  { label: "Public sector", words: [/\bgovernment\b/i, /\bpublic sector\b/i, /\bmunicipal/i, /\bministry\b/i, /\bcity of\b/i, /\bagency\b/i] },
  { label: "Education", words: [/\buniversit(y|ies)\b/i, /\bschool/i, /\beducation\b/i, /\bcollege\b/i] },
  { label: "Telecom and media", words: [/\btelecom/i, /\bmobile operator\b/i, /\bbroadcast/i, /\bmedia company\b/i, /\bpublishing\b/i] },
  { label: "Transport and logistics", words: [/\blogistics\b/i, /\btransport(ation)?\b/i, /\bshipping\b/i, /\bairline/i, /\brail(way|road)?\b/i, /\bsupply chain\b/i] },
  { label: "Professional services", words: [/\bconsulting\b/i, /\baccounting firm\b/i, /\blaw firm\b/i, /\bprofessional services\b/i, /\bauditor/i] },
  { label: "Real estate and construction", words: [/\breal estate\b/i, /\bconstruction\b/i, /\bproperty (management|developer)\b/i, /\bhousing\b/i] },
];

const TITLE_WEIGHT = 3;
/** Score needed to name an industry: one hit in the title, or three separate mentions in the text. */
const INDUSTRY_THRESHOLD = 3;

export function industryOf(title: string, text: string): { label: string | null; evidence: string[] } {
  const body = text.slice(0, 5_000);
  let best: { label: string; score: number; evidence: string[] } | null = null;
  for (const industry of INDUSTRIES) {
    let score = 0;
    const evidence: string[] = [];
    for (const word of industry.words) {
      const inTitle = word.exec(title)?.[0];
      const inBody = word.exec(body)?.[0];
      if (inTitle) { score += TITLE_WEIGHT; evidence.push(inTitle.toLowerCase()); }
      else if (inBody) { score += 1; evidence.push(inBody.toLowerCase()); }
    }
    if (score >= INDUSTRY_THRESHOLD && (!best || score > best.score)) best = { label: industry.label, score, evidence: [...new Set(evidence)].slice(0, 4) };
  }
  return best ? { label: best.label, evidence: best.evidence } : { label: null, evidence: [] };
}

const FIGURE: RegExp[] = [
  /\b\d{1,3}(?:[.,]\d+)?\s?%/,
  /\bfrom\s+\d[\d.,]*\s*(?:[a-z]+\s+){0,2}to\s+\d[\d.,]*/i,
  /\b\d+(?:[.,]\d+)?\s?(?:x|×)\b/i,
  /[$€£]\s?\d[\d.,]*\s?(?:k|m|bn|million|billion|thousand)?\b/i,
  /\b\d+\s+(?:hours?|days?|weeks?|months?)\s+(?:saved|faster|less|shorter|sooner|earlier)\b/i,
  /\b(?:reduced|cut|saved|increased|improved|grew|decreased|lowered)\b[^.]{0,60}\bby\s+\d/i,
];

/** The story's own sentences that state a figure, shortest-first trimmed, at most three. */
export function resultsOf(text: string): string[] {
  const sentences = text.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z“"])/).map((sentence) => sentence.trim()).filter((sentence) => sentence.length >= 20 && sentence.length <= 400);
  const picked: string[] = [];
  for (const sentence of sentences) {
    if (!FIGURE.some((pattern) => pattern.test(sentence))) continue;
    const trimmed = sentence.length > 160 ? `${sentence.slice(0, 157).trimEnd()}…` : sentence;
    if (!picked.some((other) => other.slice(0, 40) === trimmed.slice(0, 40))) picked.push(trimmed);
    if (picked.length === 3) break;
  }
  return picked;
}

export function readStory(input: { url: string; title: string; text: string; companyName: string }): StoryFacts {
  const industry = industryOf(input.title, input.text);
  return {
    customer: customerFromAddress(input.url, input.companyName) ?? customerFromTitle(input.title, input.companyName),
    industry: industry.label, industryEvidence: industry.evidence, results: resultsOf(input.text),
  };
}

export interface StorySummary {
  count: number;
  withResults: number;
  withIndustry: number;
  industries: Array<{ label: string; count: number }>;
  years: Array<{ year: number; count: number }>;
}

/** Counts a company's stories: how many state a result, how many name an industry, and the spread. */
export function summarizeStories(stories: ReadonlyArray<{ facts: StoryFacts; publishedAt: string | null }>): StorySummary {
  const industries = new Map<string, number>();
  const years = new Map<number, number>();
  for (const story of stories) {
    if (story.facts.industry) industries.set(story.facts.industry, (industries.get(story.facts.industry) ?? 0) + 1);
    const year = story.publishedAt ? Number(story.publishedAt.slice(0, 4)) : NaN;
    if (Number.isFinite(year)) years.set(year, (years.get(year) ?? 0) + 1);
  }
  return {
    count: stories.length,
    withResults: stories.filter((story) => story.facts.results.length > 0).length,
    withIndustry: stories.filter((story) => story.facts.industry).length,
    industries: [...industries.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    years: [...years.entries()].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year),
  };
}
