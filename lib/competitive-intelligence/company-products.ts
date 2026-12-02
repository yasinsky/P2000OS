import { siteProfileText } from "./competitor-discovery";
import { refinedSourceClass } from "./candidate-identity";
import { pageNameFromUrl } from "./site-structure";
import type { CiSourceClass } from "./types";
import { offeringKey } from "./support-offerings";
import { findProductMentions, type MentionDocument, type MentionSource } from "./product-mentions";
import { listProductOverrides, productUrlKey, isExcludedUrl, type ProductExclusionReason, type ProductOverride } from "./company-product-overrides";

/**
 * A company's products, read from its website structure: every page under its product
 * section ("/products/clm", "/solutions/hr") is one product, named after its place in the
 * site and described by the page's own tagline. Read-only projection over stored scan
 * rows and evidence; nothing is fetched and no model is called.
 */

export interface CompanyProduct {
  url: string;
  name: string;
  /** The page's own one-line description, or null when the page was not collected. */
  tagline: string | null;
  /** True when a person listed this URL on the profile; false when the scan found it. */
  declared: boolean;
  /** True when a person corrected the name or description. */
  edited?: boolean;
  /** True when a person added this product by hand. */
  manual?: boolean;
  /** Where it was found: the website's product section, the support site, or a person. More distinct sources rank higher. */
  sources?: ProductSource[];
  /** The support-site page that documents it, when the support site names it. */
  supportUrl?: string;
  /** Titles of the uploaded files, release notes and emails that name it, at most three. */
  foundIn?: string[];
}

export type ProductSource = "website" | "support" | "manual" | MentionSource;

/** What the support site lists under one product or feature heading. */
export interface SupportOfferingInput { url: string; name: string; articles: number }

export interface ExcludedProduct {
  url: string;
  name: string;
  reason: ProductExclusionReason | null;
}

export interface CompanyProducts {
  products: CompanyProduct[];
  excluded: ExcludedProduct[];
}

const MAX_PRODUCTS = 30;

function key(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^www\./, "").toLowerCase()}${parsed.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return url.toLowerCase();
  }
}

function firstSentence(value: string | null | undefined, companyName: string) {
  if (!value) return null;
  const sentence = value.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/)[0]?.trim() ?? "";
  if (sentence.length < 12 || sentence.toLowerCase() === companyName.toLowerCase()) return null;
  return sentence.length > 150 ? `${sentence.slice(0, 147).trimEnd()}…` : sentence;
}

/** "Agreement Preparation | Docusign" → "Agreement Preparation". */
function nameFromTitle(title: string | null | undefined, companyName: string) {
  if (!title) return null;
  const brand = companyName.toLowerCase();
  const part = title.split(/\s+[|–—·:-]\s+/).map((segment) => segment.trim()).find((segment) => segment && !segment.toLowerCase().includes(brand));
  return part && part.length <= 60 ? part : null;
}

/** Products found in more places rank higher; one found only on the support site comes after every other. */
function rankOf(product: CompanyProduct) {
  const sources = product.sources ?? ["website"];
  return sources.length === 1 && sources[0] === "support" ? 0 : sources.length;
}

/** Where a product named only in a file is kept: no page of its own, so an address under the company's site that is never opened. */
export function mentionedProductUrl(websiteUrl: string | null | undefined, key: string) {
  let host = "product-mentions.invalid";
  try { if (websiteUrl) host = new URL(websiteUrl.includes("://") ? websiteUrl : `https://${websiteUrl}`).hostname; } catch { /* keep the placeholder host */ }
  return `https://${host}/mentioned-product/${key}`;
}

const FILE_SOURCES: readonly ProductSource[] = ["upload", "release_notes", "email"];
export const isMentionOnly = (product: Pick<CompanyProduct, "sources">) => Boolean(product.sources?.length) && product.sources!.every((source) => FILE_SOURCES.includes(source));

/** Uploaded files, release notes and emails: a product they name joins its other sources; a name only they use is added when it reads as a product heading. */
function addMentions(
  input: { companyName: string; documents?: MentionDocument[]; websiteUrl?: string | null },
  products: CompanyProduct[],
  excluded: ExcludedProduct[],
  context: { byKey: Map<string, ProductOverride>; excludedKeys: Set<string>; brands: string[] },
) {
  if (!input.documents?.length) return;
  const { brands } = context;
  const byName = new Map(products.map((product) => [offeringKey(product.name, brands), product]));
  // A hidden product stays hidden however many files name it.
  const hidden = new Set(excluded.map((item) => offeringKey(item.name, brands)).filter(Boolean));
  const result = findProductMentions(input.documents, { brandNames: brands, known: [...products, ...excluded].map((item) => ({ name: item.name })) });
  const join = (product: CompanyProduct, sources: MentionSource[], titles: string[]) => {
    product.sources = [...new Set([...(product.sources ?? ["website"]), ...sources])];
    product.foundIn = [...new Set([...(product.foundIn ?? []), ...titles])].slice(0, 3);
  };
  for (const [key, found] of result.known) {
    const match = byName.get(key);
    if (match) join(match, found.sources, found.titles);
  }
  for (const found of result.added) {
    if (hidden.has(found.key) || byName.has(found.key)) continue;
    const url = mentionedProductUrl(input.websiteUrl, found.key);
    const urlKey = productUrlKey(url);
    const override = context.byKey.get(urlKey);
    if (override?.state === "excluded") { excluded.push({ url, name: override.name ?? found.name, reason: override.reason }); continue; }
    const product: CompanyProduct = {
      url, name: override?.name ?? found.name, declared: false, sources: [], foundIn: [],
      tagline: override?.tagline ?? null, edited: override?.state === "edited" || undefined,
    };
    join(product, found.sources, found.titles);
    products.push(product);
    byName.set(found.key, product);
  }
}

export function deriveCompanyProductSet(input: {
  companyName: string;
  productUrls: string[];
  manifest: Array<{ url: string; sourceClass: CiSourceClass }>;
  evidence: Array<{ url: string; title: string | null; html: string | null }>;
  overrides?: ProductOverride[];
  /** Products and features the support site lists, read earlier. */
  supportOfferings?: SupportOfferingInput[];
  /** The company's own names (its name, other names), left out when two names for one product are compared. */
  brandNames?: string[];
  /** Uploaded files, release-notes entries and forwarded emails, read from stored evidence. */
  documents?: MentionDocument[];
  /** The company's website, for the address a product named only in a file is kept under. */
  websiteUrl?: string | null;
}): CompanyProducts {
  const overrides = input.overrides ?? [];
  const excludedKeys = new Set(overrides.filter((item) => item.state === "excluded").map((item) => item.urlKey));
  const byKey = new Map(overrides.map((item) => [item.urlKey, item]));
  const manual = overrides.filter((item) => item.state === "added");
  // Scanned candidates minus exclusions (a hidden page hides everything below it), plus manual additions.
  const all = deriveCompanyProducts({
    ...input,
    productUrls: [...manual.map((item) => item.url), ...input.productUrls],
  }, Number.POSITIVE_INFINITY);
  const products: CompanyProduct[] = [];
  const excluded: ExcludedProduct[] = [];
  for (const product of all) {
    const override = byKey.get(productUrlKey(product.url));
    if (override?.state === "excluded" || isExcludedUrl(excludedKeys, product.url)) {
      excluded.push({ url: product.url, name: override?.name ?? product.name, reason: override?.reason ?? null });
      continue;
    }
    products.push({
      ...product,
      name: override?.name ?? product.name,
      tagline: override ? override.tagline ?? (override.name ? null : product.tagline) : product.tagline,
      edited: override?.state === "edited" || undefined,
      manual: override?.state === "added" || undefined,
      sources: [override?.state === "added" ? "manual" : "website"],
    });
  }
  for (const item of manual) {
    if (!products.some((entry) => productUrlKey(entry.url) === item.urlKey) && !excludedKeys.has(item.urlKey)) {
      products.push({ url: item.url, name: item.name ?? item.url, tagline: item.tagline, declared: true, manual: true, sources: ["manual"] });
    }
  }
  // The support site: the same product named there joins it as a second source; one named only there is added after the rest.
  const brands = input.brandNames ?? [input.companyName];
  const brandKeys = new Map(products.map((product) => [offeringKey(product.name, brands), product]));
  for (const offering of input.supportOfferings ?? []) {
    const urlKey = productUrlKey(offering.url);
    const override = byKey.get(urlKey);
    if (override?.state === "excluded" || isExcludedUrl(excludedKeys, offering.url)) {
      excluded.push({ url: offering.url, name: override?.name ?? offering.name, reason: override?.reason ?? null });
      continue;
    }
    const name = override?.name ?? offering.name;
    // "Using Vicosight": once the company's own name and filler are removed nothing is left, so it names the company, not a product.
    if (!offeringKey(offering.name, brands)) continue;
    const match = brandKeys.get(offeringKey(offering.name, brands)) ?? brandKeys.get(offeringKey(name, brands));
    if (match) {
      if (!match.sources?.includes("support")) match.sources = [...(match.sources ?? ["website"]), "support"];
      match.supportUrl ??= offering.url;
      continue;
    }
    const added: CompanyProduct = {
      url: offering.url, name, declared: false, sources: ["support"], supportUrl: offering.url,
      tagline: override?.tagline ?? `${offering.articles} support ${offering.articles === 1 ? "article" : "articles"}`,
      edited: override?.state === "edited" || undefined,
    };
    products.push(added);
    brandKeys.set(offeringKey(name, brands), added);
  }
  addMentions(input, products, excluded, { byKey, excludedKeys, brands });
  products.sort((left, right) => rankOf(right) - rankOf(left));
  // A hidden product the scan no longer finds is still listed, so it can be restored.
  for (const item of overrides) {
    if (item.state === "excluded" && !excluded.some((entry) => productUrlKey(entry.url) === item.urlKey)) {
      excluded.push({ url: item.url, name: item.name ?? pageNameFromUrl(item.url) ?? item.url, reason: item.reason });
    }
  }
  return { products: products.slice(0, MAX_PRODUCTS), excluded };
}

export function deriveCompanyProducts(input: {
  companyName: string;
  productUrls: string[];
  manifest: Array<{ url: string; sourceClass: CiSourceClass }>;
  evidence: Array<{ url: string; title: string | null; html: string | null }>;
}, limit = MAX_PRODUCTS): CompanyProduct[] {
  const pages = new Map(input.evidence.map((item) => [key(item.url), item]));
  const products = new Map<string, CompanyProduct>();
  const add = (url: string, declared: boolean) => {
    const id = key(url);
    const existing = products.get(id);
    if (existing) {
      existing.declared ||= declared;
      return;
    }
    const page = pages.get(id);
    const text = page?.html ? siteProfileText(page.html) : null;
    const name = pageNameFromUrl(url) ?? nameFromTitle(text?.title ?? page?.title, input.companyName);
    // A section root ("/products") lists products; it is not one.
    if (!name) return;
    products.set(id, {
      url,
      name,
      tagline: firstSentence(text?.description, input.companyName) ?? firstSentence(text?.headings[0], input.companyName) ?? nameFromTitle(text?.title ?? page?.title, input.companyName),
      declared,
    });
  };
  for (const url of input.productUrls) add(url, true);
  for (const row of input.manifest) {
    if (refinedSourceClass(row.sourceClass, row.url) === "product_pages") add(row.url, false);
  }
  return [...products.values()]
    .map((product) => (product.tagline?.toLowerCase() === product.name.toLowerCase() ? { ...product, tagline: null } : product))
    .sort((left, right) => Number(right.declared) - Number(left.declared) || left.url.split("/").length - right.url.split("/").length || left.name.localeCompare(right.name))
    .slice(0, limit);
}

/** Stored rows for one company: its declared product URLs, every scanned URL and the head of each collected page. */
/**
 * `withMentions` also reads the company's stored files, release notes and emails (up to 60 documents) for product names. Only the
 * profile page shows them, so other callers leave it off and skip that read.
 */
export async function listCompanyProducts(db: D1Database, company: { id: string; name: string; productUrls: string[]; aliases?: string[]; websiteUrl?: string | null }, options: { withMentions?: boolean } = {}): Promise<CompanyProducts> {
  const [overrides, supportOfferings, documents, manifest, evidence] = await Promise.all([
    listProductOverrides(db, company.id),
    listSupportOfferings(db, company.id),
    options.withMentions ? listMentionDocuments(db, company.id) : Promise.resolve([] as MentionDocument[]),
    db.prepare(`
      SELECT DISTINCT COALESCE(m.final_url, m.requested_url) AS url, m.source_class AS sourceClass
      FROM ci_scan_manifest m JOIN ci_company_profile_scan_runs r ON r.id = m.scan_id
      WHERE r.company_id = ? LIMIT 400
    `).bind(company.id).all<{ url: string; sourceClass: CiSourceClass }>().catch(() => ({ results: [] as Array<{ url: string; sourceClass: CiSourceClass }> })),
    db.prepare(`
      SELECT COALESCE(e.canonical_url, e.original_url) AS url, e.title AS title, substr(e.original_content, 1, 12000) AS html
      FROM ci_evidence e WHERE e.company_id = ? AND e.duplicate_of_id IS NULL
      ORDER BY e.retrieved_at DESC LIMIT 80
    `).bind(company.id).all<{ url: string | null; title: string | null; html: string | null }>().catch(() => ({ results: [] as Array<{ url: string | null; title: string | null; html: string | null }> })),
  ]);
  return deriveCompanyProductSet({
    overrides,
    supportOfferings,
    documents,
    websiteUrl: company.websiteUrl ?? company.productUrls[0] ?? null,
    brandNames: [company.name, ...(company.aliases ?? [])],
    companyName: company.name,
    productUrls: company.productUrls,
    manifest: manifest.results,
    evidence: evidence.results.flatMap((row) => (row.url ? [{ url: row.url, title: row.title, html: row.html }] : [])),
  });
}

/** What the support site was last read to list. Before the migration is applied the list is simply empty. */
export async function listSupportOfferings(db: D1Database, companyId: string): Promise<SupportOfferingInput[]> {
  const result = await db.prepare("SELECT url, name, articles FROM ci_company_support_offerings WHERE company_id = ? ORDER BY articles DESC, name")
    .bind(companyId).all<SupportOfferingInput>().catch(() => ({ results: [] as SupportOfferingInput[] }));
  return result.results;
}

/** Replaces the company's support-site offerings with what the site lists now. */
export async function saveSupportOfferings(db: D1Database, companyId: string, siteUrl: string, offerings: SupportOfferingInput[], now = new Date().toISOString()) {
  await db.batch([
    db.prepare("DELETE FROM ci_company_support_offerings WHERE company_id = ?").bind(companyId),
    ...offerings.map((offering) => db.prepare(
      "INSERT OR REPLACE INTO ci_company_support_offerings (company_id, url_key, url, name, articles, site_url, read_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(companyId, productUrlKey(offering.url), offering.url, offering.name, offering.articles, siteUrl, now)),
  ]);
}

/** Stored uploaded files (slides, documents), release-notes entries and forwarded emails of one company. Reads only stored text. */
export async function listMentionDocuments(db: D1Database, companyId: string): Promise<MentionDocument[]> {
  const result = await db.prepare(`
    SELECT e.id AS id, e.title AS title, substr(e.normalized_content, 1, 20000) AS text, e.metadata_json AS metadata, s.source_type AS sourceType
    FROM ci_evidence e LEFT JOIN ci_sources s ON s.id = e.source_id
    WHERE e.company_id = ? AND e.duplicate_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
      AND (s.source_type = 'release_notes'
        OR json_extract(e.metadata_json, '$.importKind') = 'release_notes_file'
        OR json_extract(e.metadata_json, '$.file.type') IS NOT NULL
        OR json_extract(e.metadata_json, '$.emailId') IS NOT NULL)
    ORDER BY e.retrieved_at DESC LIMIT 60
  `).bind(companyId).all<{ id: string; title: string | null; text: string | null; metadata: string | null; sourceType: string | null }>().catch(() => ({ results: [] as Array<{ id: string; title: string | null; text: string | null; metadata: string | null; sourceType: string | null }> }));
  return result.results.flatMap((row) => {
    let meta: { importKind?: string; emailId?: string; product?: string; file?: { type?: string } } = {};
    try { meta = JSON.parse(row.metadata ?? "{}"); } catch { /* unreadable metadata: treat as an upload */ }
    const source: MentionSource = meta.importKind === "release_notes_file" || row.sourceType === "release_notes" ? "release_notes" : meta.file?.type === "eml" || meta.emailId ? "email" : "upload";
    return row.text ? [{ id: row.id, title: row.title ?? "", source, text: row.text, product: source === "release_notes" ? meta.product ?? null : null }] : [];
  });
}
