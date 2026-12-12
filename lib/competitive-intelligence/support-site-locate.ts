import { hostOf, registrableDomain } from "./source-discovery";
import { sourceClassOf } from "./grades";
import { supportSiteCandidates } from "./support-offerings";

/** Where a company's help center is: a registered source, a scanned page or a usual subdomain. The page reader is passed in. */

export async function findSupportSite(company: { websiteUrl: string | null; ownedDomains: string[] }, db: D1Database, companyId: string, read: (url: string) => Promise<{ html: string; finalUrl: string } | null>): Promise<{ url: string; page: { html: string; finalUrl: string } } | null> {
  // A support site a person registered under Sources comes first, wherever it is hosted (a help center is often on another
  // domain); then one the scan found on the company's own domain, then the usual subdomains.
  const registered = (await db.prepare("SELECT url, source_type AS sourceType FROM ci_sources WHERE company_id = ? AND enabled = 1 LIMIT 100")
    .bind(companyId).all<{ url: string; sourceType: string }>().catch(() => ({ results: [] as Array<{ url: string; sourceType: string }> }))).results
    .filter((row) => ["support_site", "product_documentation"].includes(sourceClassOf({ sourceType: row.sourceType, url: row.url })))
    .sort((left, right) => Number(sourceClassOf({ sourceType: right.sourceType, url: right.url }) === "support_site") - Number(sourceClassOf({ sourceType: left.sourceType, url: left.url }) === "support_site"))
    .map((row) => row.url);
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
  const candidates = [...new Set([
    ...registered.flatMap((url) => [url, `${new URL(url).origin}/`]),
    ...onOwnDomain.map((value) => `${new URL(value).origin}/`),
    ...supportSiteCandidates(company.websiteUrl, company.ownedDomains),
  ])];
  for (const url of candidates) {
    const page = await read(url);
    if (page) return { url, page };
  }
  return null;
}
