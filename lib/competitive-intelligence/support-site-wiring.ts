import { acquirePublicDocument } from "./collection";
import { saveSupportOfferings } from "./company-products";
import { getCiRepository } from "./repository";
import { findSupportSite, supportPageReader, supportSiteBlockedMessage } from "./support-site-locate";
import { listCompanyProducts } from "./company-products";
import { productUrlKey } from "./company-product-overrides";
import { readSiblingPages, readSupportSite, type SiblingPage } from "./support-offerings";
import { CiValidationError } from "./types";
import { normalizePublicUrl } from "./validation";

/** Production wiring for reading a company's help center: the shared page reader and the offerings table. */

function reader() {
  const repository = getCiRepository();
  return supportPageReader({
    acquire: (url, options) => acquirePublicDocument(url, options),
    overrideActive: (host) => repository.hostOverrideActive(host, Date.now()),
  });
}

/** Reads the company's help center and keeps what it lists as products and features. `url` overrides the search for the site. */
export async function readSupportSiteFor(companyId: string, url?: string | null) {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("The company could not be found.", "COMPANY_NOT_FOUND", 404);
  if (company.status !== "active") throw new CiValidationError("Archived companies are read-only. Restore the company first.", "COMPANY_ARCHIVED", 409);
  const db = repository.db;
  const { read, blocked } = reader();
  const found = url ? null : await findSupportSite(company, db, companyId, read);
  const start = url ? normalizePublicUrl(url) : found?.url;
  if (!start && blocked.size) throw new CiValidationError(supportSiteBlockedMessage(blocked), "SUPPORT_SITE_BLOCKED", 422);
  if (!start) throw new CiValidationError("No support site was found on this company's domains. Paste its address.", "SUPPORT_SITE_NOT_FOUND", 404);
  const { offerings, pagesRead } = await readSupportSite(start, { readHtml: read }, found?.page);
  if (!pagesRead && blocked.size) throw new CiValidationError(supportSiteBlockedMessage(blocked), "SUPPORT_SITE_BLOCKED", 422);
  if (!offerings.length) throw new CiValidationError("The support site was read but no products or features could be told apart on it.", "SUPPORT_SITE_EMPTY", 422);
  await saveSupportOfferings(db, companyId, start, offerings);
  return { siteUrl: start, pagesRead, found: offerings.length };
}

/**
 * Pages beside a product page a person just added, named like products and not yet on the profile (listed or hidden).
 * The added page's own menu is the schema: one link is enough to find the rest of its section.
 */
export async function findSiblingProductsFor(companyId: string, url: string): Promise<{ siblings: SiblingPage[] }> {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("The company could not be found.", "COMPANY_NOT_FOUND", 404);
  const start = normalizePublicUrl(url);
  const { read, blocked } = reader();
  const page = await read(start);
  if (!page && blocked.size) throw new CiValidationError(supportSiteBlockedMessage(blocked), "SUPPORT_SITE_BLOCKED", 422);
  if (!page) return { siblings: [] };
  const { products, excluded } = await listCompanyProducts(repository.db, { id: company.id, name: company.name, productUrls: company.productUrls, aliases: company.aliases, websiteUrl: company.websiteUrl });
  const taken = new Set([...products, ...excluded].map((item) => productUrlKey(item.url)));
  taken.add(productUrlKey(start));
  return { siblings: readSiblingPages(page.html, page.finalUrl).filter((item) => !taken.has(productUrlKey(item.url))) };
}
