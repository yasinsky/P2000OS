import { CI_TAXONOMY, type CiTaxonomySlug } from "./types";

const entityMap: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(value: string) {
  return value.replace(
    /&(#x?[0-9a-f]+|[a-z]+);/gi,
    (match, entity: string) => {
      const normalized = entity.toLowerCase();
      if (normalized.startsWith("#x")) {
        const code = Number.parseInt(normalized.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      if (normalized.startsWith("#")) {
        const code = Number.parseInt(normalized.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return entityMap[normalized] ?? match;
    },
  );
}

export function normalizeEvidenceText(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractHtmlDocument(html: string) {
  const title =
    html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ??
    html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ??
    "Untitled source";
  const language =
    html.match(/<html\b[^>]*\blang=["']?([^"'\s>]+)/i)?.[1]?.toLowerCase() ??
    null;
  const withoutNoise = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|p|div|section|article|header|main|h[1-6]|li|tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return {
    title: normalizeEvidenceText(decodeEntities(title.replace(/<[^>]+>/g, " "))),
    language,
    text: normalizeEvidenceText(decodeEntities(withoutNoise)),
  };
}

export async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

const taxonomyPatterns: Record<CiTaxonomySlug, RegExp> = {
  product: /\b(product|feature|platform|solution|release|roadmap)\b/i,
  pricing: /\b(price|pricing|cost|fee|subscription)\b/i,
  packaging: /\b(package|packaging|tier|plan|bundle)\b/i,
  positioning: /\b(position|positioning|differentiat|category leader)\b/i,
  messaging: /\b(message|messaging|tagline|campaign|narrative)\b/i,
  audience: /\b(audience|customer|buyer|persona|segment)\b/i,
  launch: /\b(launch\w*|announc\w*|introduc\w*|unveil\w*|general availability)\b/i,
  partnership: /\b(partner|partnership|integration|alliance)\b/i,
  hiring: /\b(hiring|hire|recruit|open role|job opening)\b/i,
  leadership: /\b(ceo|chief|leadership|appoint|executive)\b/i,
  acquisition: /\b(acqui|merger|takeover)\b/i,
  funding: /\b(funding|fundraise|investment|series [a-z]|valuation)\b/i,
  technology: /\b(technology|technical|architecture|api|developer|ai|machine learning)\b/i,
  security: /\b(security|secure|vulnerab|encryption|breach)\b/i,
  compliance: /\b(compliance|compliant|regulation|certification|gdpr|soc 2|iso 27001)\b/i,
  "customer-story": /\b(customer story|case study|customer success|testimonial)\b/i,
  "thought-leadership": /\b(thought leadership|research report|whitepaper|webinar|keynote|opinion)\b/i,
  publication: /\b(publication|report|bulletin|paper|statement|opinion)\b/i,
  "standards-guidance": /\b(standard|guidance|guideline|technical standard|implementation guide|taxonomy)\b/i,
  consultation: /\b(consultation|call for evidence|request for comment|feedback period)\b/i,
  "regulatory-announcement": /\b(regulatory|regulation|supervisory|authority|mandate|rulemaking|enforcement)\b/i,
  affiliation: /\b(affiliate|affiliation|member of|membership|network of members)\b/i,
  "related-entity": /\b(branch|chapter|national body|local representative|regional body|member organisation|member organization)\b/i,
  "event-deadline": /\b(event|conference|workshop|webinar|deadline|due date|application period)\b/i,
};

export function classifyEvidenceText(value: string) {
  const normalized = normalizeEvidenceText(value);
  return CI_TAXONOMY
    .filter(([slug]) => taxonomyPatterns[slug].test(normalized))
    .map(([slug, label]) => ({ slug, label, confidence: 0.72 }));
}
