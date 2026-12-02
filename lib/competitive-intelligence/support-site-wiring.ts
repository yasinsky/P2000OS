import { hostOf, registrableDomain } from "./source-discovery";
import { readHtml } from "./discovery/gated-downloads-wiring";
import { saveSupportOfferings } from "./company-products";
import { getCiRepository } from "./repository";
import { readSupportSite, supportSiteCandidates } from "./support-offerings";
import { CiValidationError } from "./types";
import { normalizePublicUrl } from "./validation";

/** Production wiring for reading a company's help center: the shared page reader and the offerings table. */

async function findSupportSite(company: { websiteUrl: string | null; ownedDomains: string[] }, db: D1Database, companyId: string): Promise<{ url: string; page: { html: string; finalUrl: string } } | null> {
  // A support site the scan already found on the company's own domain comes first, then the usual subdomains.
  const known = await db.prepare(`
    SELECT DISTINCT COALESCE(m.final_url, m.requested_url) AS url
    FROM ci_scan_manifest m JOIN ci_company_profile_scan_runs r ON r.id = m.scan_id
    WHERE r.company_id = ? AND m.source_class IN ('support_site', 'product_documentation') LIMIT 20
  `).bind(companyId).all<{ url: string }>().catch(() => ({ results: [] as Array<{ url: string }> }));
  const roots = new Set([company.websiteUrl, ...company.ownedDomains.map((domain) => `https://${domain}`)].flatMap((value) => {
    const host = value ? hostOf(value) : null;
    return host ? [registrableDomain(host)] : [];
  }));
  const onOwnDomain = known.results.map((row) => row.url).filter((url) => { const host = hostOf(url); return host && roots.has(registrableDomain(host)); });
  for (const url of [...new Set(onOwnDomain.map((value) => `${new URL(value).origin}/`)), ...supportSiteCandidates(company.websiteUrl, company.ownedDomains)]) {
    const page = await readHtml(url);
    if (page) return { url, page };
  }
  return null;
}

/** Reads the company's help center and keeps what it lists as products and features. `url` overrides the search for the site. */
export async function readSupportSiteFor(companyId: string, url?: string | null) {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("The company could not be found.", "COMPANY_NOT_FOUND", 404);
  if (company.status !== "active") throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
  const db = repository.db;
  const found = url ? null : await findSupportSite(company, db, companyId);
  const start = url ? normalizePublicUrl(url) : found?.url;
  if (!start) throw new CiValidationError("No support site was found on this company's domains. Paste its address.", "SUPPORT_SITE_NOT_FOUND", 404);
  const { offerings, pagesRead } = await readSupportSite(start, { readHtml }, found?.page);
  if (!offerings.length) throw new CiValidationError("The support site was read but no products or features could be told apart on it.", "SUPPORT_SITE_EMPTY", 422);
  await saveSupportOfferings(db, companyId, start, offerings);
  return { siteUrl: start, pagesRead, found: offerings.length };
}
