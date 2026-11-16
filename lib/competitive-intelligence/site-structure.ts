import type { CiSourceClass } from "./types";

/**
 * Website structure, read from the URL. A company's site is organised in sections
 * ("/products/…", "/nieuws/…", "/karriere/…"); the section tells what a page is before
 * anything is fetched. Section names are matched as whole path segments, in English and
 * in the languages our users' markets use (Dutch, German, French, Spanish, Italian,
 * Portuguese, Nordic). Pure: no runtime dependencies, safe for client components.
 */

type Section = Exclude<CiSourceClass, "linkedin" | "youtube" | "review_site" | "press_release_service" | "business_database" | "web_archive" | "podcast_transcript" | "corporate_website">;

/** Most specific first: "/products/release-notes" is release notes, not a product page. */
const SECTION_SEGMENTS: Array<[Section, string[]]> = [
  ["release_notes", ["release-notes", "releasenotes", "releases", "changelog", "change-log", "whats-new", "what-is-new", "product-updates", "roadmap", "product-roadmap", "neuerungen", "nouveautes", "novedades", "novita"]],
  ["newsroom", ["news", "newsroom", "press", "press-room", "pressroom", "press-releases", "media-centre", "media-center", "company-news", "nieuws", "pers", "persberichten", "aktuelles", "neuigkeiten", "presse", "pressemitteilungen", "actualites", "communiques", "noticias", "prensa", "sala-de-prensa", "notizie", "stampa", "imprensa", "nyheter", "nyheder", "uutiset"]],
  ["product_documentation", ["docs", "documentation", "developers", "developer", "api-docs", "dokumentation", "documentatie", "documentacion", "documentazione"]],
  ["support_site", ["support", "help", "help-center", "helpcenter", "faq", "faqs", "knowledge-base", "kennisbank", "hilfe", "aide", "ayuda", "aiuto", "ondersteuning"]],
  ["careers", ["careers", "career", "jobs", "vacancies", "join-us", "work-with-us", "vacatures", "werken-bij", "karriere", "stellenangebote", "carrieres", "recrutement", "emploi", "empleo", "trabaja-con-nosotros", "lavora-con-noi", "carreiras", "jobb", "karriar"]],
  ["event_website", ["events", "event", "webinars", "webinar", "conferences", "evenementen", "veranstaltungen", "evenements", "eventos", "eventi"]],
  ["public_newsletter", ["newsletter", "newsletters", "nieuwsbrief", "nieuwsbrieven"]],
  ["blog", ["blog", "blogs", "articles", "insights", "stories", "magazine", "journal", "artikelen", "artikel", "magazin", "ratgeber", "kennis", "kennisbank-artikelen", "articulos"]],
  ["product_pages", ["products", "product", "solutions", "solution", "platform", "features", "feature", "capabilities", "pricing", "plans", "use-cases", "industries", "integrations", "producten", "oplossingen", "functies", "prijzen", "tarieven", "produkte", "produkt", "loesungen", "losungen", "funktionen", "preise", "produits", "produit", "fonctionnalites", "tarifs", "productos", "producto", "soluciones", "precios", "funcionalidades", "prodotti", "soluzioni", "prezzi", "produtos", "solucoes", "precos"]],
];

const LOCALE_SEGMENT = /^[a-z]{2}(?:[-_][a-z]{2,4})?$/i;

function segmentsOf(url: string) {
  const parsed = new URL(url);
  let pathname = parsed.pathname;
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // A malformed escape stays as written.
  }
  const segments = pathname.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split("/").filter(Boolean);
  // "/en-us/products/…" and "/nl/producten/…": the locale is not a section.
  return segments.length > 1 && LOCALE_SEGMENT.test(segments[0]) ? segments.slice(1) : segments;
}

/** The site section a URL sits in, or null when its path names none. Only the first three segments count. */
export function siteSectionOf(url: string): Section | null {
  let segments: string[];
  try {
    segments = segmentsOf(url).slice(0, 3).map((segment) => segment.replace(/\.(?:html?|php|aspx?)$/, ""));
  } catch {
    return null;
  }
  for (const [section, names] of SECTION_SEGMENTS) {
    if (segments.some((segment) => names.includes(segment))) return section;
  }
  return null;
}

/** "agreement-preparation" → "Agreement preparation"; the section root ("/products") → null. */
export function pageNameFromUrl(url: string): string | null {
  let segments: string[];
  try {
    segments = segmentsOf(url);
  } catch {
    return null;
  }
  const last = segments.at(-1)?.replace(/\.(?:html?|php|aspx?)$/, "");
  if (!last || segments.length < 2 || SECTION_SEGMENTS.some(([, names]) => names.includes(last))) return null;
  const words = decodeURIComponent(last).replace(/[-_+]+/g, " ").trim();
  if (!words || /^\d+$/.test(words)) return null;
  const upper = new Set(["api", "apis", "ai", "crm", "clm", "sso", "sms", "iam", "hr", "erp", "sdk", "gdpr", "esg"]);
  return words.split(" ").map((word, index) => upper.has(word) ? (word === "apis" ? "APIs" : word.toUpperCase()) : index === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word).join(" ");
}

type ProbeClass = "release_notes" | "newsroom" | "blog" | "product_pages" | "careers";

const CONVENTIONAL_PATHS: Record<string, Record<ProbeClass, string[]>> = {
  en: { release_notes: ["/changelog", "/release-notes"], newsroom: ["/news", "/press"], blog: ["/blog"], product_pages: ["/products", "/pricing"], careers: ["/careers"] },
  nl: { release_notes: ["/changelog", "/release-notes"], newsroom: ["/nieuws", "/news"], blog: ["/blog"], product_pages: ["/producten", "/oplossingen"], careers: ["/vacatures", "/werken-bij"] },
  de: { release_notes: ["/changelog", "/release-notes"], newsroom: ["/aktuelles", "/presse"], blog: ["/blog"], product_pages: ["/produkte", "/loesungen"], careers: ["/karriere"] },
  fr: { release_notes: ["/changelog", "/nouveautes"], newsroom: ["/actualites", "/presse"], blog: ["/blog"], product_pages: ["/produits", "/solutions"], careers: ["/carrieres"] },
  es: { release_notes: ["/changelog", "/novedades"], newsroom: ["/noticias", "/prensa"], blog: ["/blog"], product_pages: ["/productos", "/soluciones"], careers: ["/empleo"] },
  it: { release_notes: ["/changelog", "/novita"], newsroom: ["/notizie", "/news"], blog: ["/blog"], product_pages: ["/prodotti", "/soluzioni"], careers: ["/lavora-con-noi"] },
  pt: { release_notes: ["/changelog", "/novidades"], newsroom: ["/noticias", "/imprensa"], blog: ["/blog"], product_pages: ["/produtos", "/solucoes"], careers: ["/carreiras"] },
};

/** Most valuable first for a first market view: dated, structured sources lead. */
export const PROBE_CLASS_ORDER: readonly ProbeClass[] = ["release_notes", "newsroom", "blog", "product_pages", "careers"];

const TLD_LANGUAGE: Record<string, string> = { nl: "nl", be: "nl", de: "de", at: "de", ch: "de", fr: "fr", es: "es", mx: "es", it: "it", pt: "pt", br: "pt" };

/** The site's language: the page's own `lang`, then the country domain, then English. */
export function siteLanguage(websiteUrl: string, htmlLanguage?: string | null) {
  const declared = htmlLanguage?.toLowerCase().slice(0, 2);
  if (declared && CONVENTIONAL_PATHS[declared]) return declared;
  try {
    const tld = new URL(websiteUrl).hostname.split(".").at(-1) ?? "";
    return TLD_LANGUAGE[tld] ?? "en";
  } catch {
    return "en";
  }
}

/**
 * Where a site of this language conventionally keeps each source class. Used to look for
 * a class the homepage did not link to (a blog only in the footer menu, a changelog on a
 * product page). Local-language paths first, then the English ones many sites keep.
 */
export function conventionalSourceUrls(websiteUrl: string, language: string, missing: readonly ProbeClass[], limit = 6) {
  const origin = new URL(websiteUrl).origin;
  const local = CONVENTIONAL_PATHS[language] ?? CONVENTIONAL_PATHS.en;
  const urls: Array<{ url: string; sourceClass: ProbeClass }> = [];
  for (const round of [0, 1]) {
    for (const sourceClass of PROBE_CLASS_ORDER) {
      if (!missing.includes(sourceClass)) continue;
      const path = [...new Set([...local[sourceClass], ...CONVENTIONAL_PATHS.en[sourceClass]])][round];
      if (path) urls.push({ url: `${origin}${path}`, sourceClass });
    }
  }
  return urls.slice(0, limit);
}
