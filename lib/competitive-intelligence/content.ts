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

const CONSENT_MARKER = /\b(?:id|class|aria-label|data-testid|data-nosnippet)\s*=\s*["'][^"']*(?:onetrust|cookiebot|cybotcookiebot|usercentrics|didomi|truste|trustarc|osano|iubenda|klaro|termly|cookieyes|cky-consent|complianz|cmplz|borlabs|cmpbox|cmp-container|sp_message|qc-cmp|cc-window|cc-banner|cookie[-_ ]?(?:banner|consent|notice|bar|popup|pop-up|modal|dialog|law|policy-banner|disclaimer|settings|preferences|wall)|consent[-_ ]?(?:banner|modal|manager|popup|dialog|bar)|gdpr[-_ ]?(?:banner|consent|notice|popup|modal|bar)|newsletter[-_ ]?(?:popup|modal)|exit[-_ ]?intent)[^"']*["']/i;

/**
 * Removes cookie-consent banners and marketing pop-ups before text extraction, so their
 * wording never becomes evidence. Nothing is clicked: a capture never gives consent, which
 * is the same as rejecting optional cookies. Works on the element that carries a known
 * consent-tool marker and everything nested inside it.
 */
export function stripConsentBanners(html: string) {
  let output = html;
  for (let pass = 0; pass < 12; pass += 1) {
    const open = /<(div|section|aside|dialog|form|footer|header|span|ul)\b[^>]*>/gi;
    let match: RegExpExecArray | null;
    let removed = false;
    while ((match = open.exec(output))) {
      if (!CONSENT_MARKER.test(match[0])) continue;
      const tag = match[1].toLowerCase();
      const walker = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
      walker.lastIndex = match.index + match[0].length;
      let depth = 1;
      let end = -1;
      let step: RegExpExecArray | null;
      while ((step = walker.exec(output))) {
        depth += step[1] ? -1 : 1;
        if (depth === 0) {
          end = step.index + step[0].length;
          break;
        }
      }
      // An unclosed banner (cut-off HTML) is removed only up to a bounded length.
      if (end === -1) end = Math.min(output.length, match.index + 20_000);
      output = `${output.slice(0, match.index)} ${output.slice(end)}`;
      removed = true;
      break;
    }
    if (!removed) break;
  }
  return output;
}

const NON_DESCRIPTIVE_TITLE = /^(untitled(?: (?:source|document|page))?|no title|home|homepage|index|document|new tab|loading\.*|page|default|\(no title\))$/i;

/**
 * A file name that points back to its source. A page title that says nothing ("Untitled source", "Home",
 * empty) is replaced by the page address: the host, plus the last path segment when there is one.
 */
export function descriptiveTitle(title: string | null | undefined, url: string): string {
  const clean = (title ?? "").replace(/\s+/g, " ").trim();
  if (clean && !NON_DESCRIPTIVE_TITLE.test(clean)) return clean;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    const segment = parsed.pathname.split("/").filter(Boolean).pop();
    const readable = segment ? decodeURIComponent(segment).replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[-_]+/g, " ").trim() : "";
    return readable ? `${host} · ${readable}` : host;
  } catch {
    return clean || url.slice(0, 120);
  }
}

export function extractHtmlDocument(html: string) {
  const title =
    html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ??
    html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ??
    "";
  const language =
    html.match(/<html\b[^>]*\blang=["']?([^"'\s>]+)/i)?.[1]?.toLowerCase() ??
    null;
  const withoutNoise = stripConsentBanners(html)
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
