import { siteProfileText } from "./competitor-discovery";
import { refinedSourceClass } from "./candidate-identity";
import { pageNameFromUrl } from "./site-structure";
import type { CiSourceClass } from "./types";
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
}

export interface ExcludedProduct {
  url: string;
  name: string;
  reason: ProductExclusionReason | null;
}

export interface CompanyProducts {
  products: CompanyProduct[];
  excluded: ExcludedProduct[];
}

const MAX_PRODUCTS = 24;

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

export function deriveCompanyProductSet(input: {
  companyName: string;
  productUrls: string[];
  manifest: Array<{ url: string; sourceClass: CiSourceClass }>;
  evidence: Array<{ url: string; title: string | null; html: string | null }>;
  overrides?: ProductOverride[];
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
    });
  }
  for (const item of manual) {
    if (!products.some((entry) => productUrlKey(entry.url) === item.urlKey) && !excludedKeys.has(item.urlKey)) {
      products.push({ url: item.url, name: item.name ?? item.url, tagline: item.tagline, declared: true, manual: true });
    }
  }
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
export async function listCompanyProducts(db: D1Database, company: { id: string; name: string; productUrls: string[] }): Promise<CompanyProducts> {
  const [overrides, manifest, evidence] = await Promise.all([
    listProductOverrides(db, company.id),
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
    companyName: company.name,
    productUrls: company.productUrls,
    manifest: manifest.results,
    evidence: evidence.results.flatMap((row) => (row.url ? [{ url: row.url, title: row.title, html: row.html }] : [])),
  });
}
