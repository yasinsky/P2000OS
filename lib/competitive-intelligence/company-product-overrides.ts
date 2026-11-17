import { CiValidationError } from "./types";
import { normalizePublicUrl } from "./validation";

/**
 * Manual curation of a company's products. The scan proposes products from the website
 * structure; a person can hide one (it belongs to another company, or is not relevant to the
 * analysis), correct its name and description, or add one the scan missed. Hidden products
 * are also kept out of source discovery and the briefing's product list. Scans never touch
 * this table, so manual decisions survive every re-scan.
 */

export type ProductOverrideState = "excluded" | "edited" | "added";
export type ProductExclusionReason = "wrong_company" | "not_relevant";

export interface ProductOverride {
  url: string;
  urlKey: string;
  state: ProductOverrideState;
  name: string | null;
  tagline: string | null;
  reason: ProductExclusionReason | null;
}

export function productUrlKey(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^www\./, "").toLowerCase()}${parsed.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return url.toLowerCase();
  }
}

export async function listProductOverrides(db: D1Database, companyId: string): Promise<ProductOverride[]> {
  const result = await db.prepare(`
    SELECT url, url_key AS urlKey, state, name, tagline, reason
    FROM ci_company_product_overrides WHERE company_id = ? ORDER BY updated_at DESC
  `).bind(companyId).all<ProductOverride>()
    // Before the migration is applied the list is simply empty.
    .catch(() => ({ results: [] as ProductOverride[] }));
  return result.results;
}

/** URL keys a person excluded: discovery and seeding must skip these. */
export async function excludedProductKeys(db: D1Database, companyId: string): Promise<Set<string>> {
  return new Set((await listProductOverrides(db, companyId)).filter((item) => item.state === "excluded").map((item) => item.urlKey));
}

export function isExcludedUrl(keys: ReadonlySet<string>, url: string) {
  if (!keys.size) return false;
  const key = productUrlKey(url);
  for (const excluded of keys) {
    if (key === excluded || key.startsWith(`${excluded}/`)) return true;
  }
  return false;
}

function cleanText(value: unknown, max: number) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

export type ProductAction =
  | { action: "exclude"; url: string; reason: ProductExclusionReason }
  | { action: "restore"; url: string }
  | { action: "edit"; url: string; name: string | null; tagline: string | null }
  | { action: "add"; url: string; name: string; tagline: string | null };

export function parseProductAction(body: Record<string, unknown>): ProductAction {
  let url: string;
  try {
    url = normalizePublicUrl(String(body.url ?? ""));
  } catch {
    throw new CiValidationError("Enter a valid public product URL.", "PRODUCT_URL_INVALID", 400);
  }
  switch (body.action) {
    case "exclude": {
      const reason = body.reason === "wrong_company" ? "wrong_company" : body.reason === "not_relevant" ? "not_relevant" : null;
      if (!reason) throw new CiValidationError("Say why the product is excluded.", "PRODUCT_REASON_REQUIRED", 400);
      return { action: "exclude", url, reason };
    }
    case "restore":
      return { action: "restore", url };
    case "edit": {
      const name = cleanText(body.name, 80);
      if (!name) throw new CiValidationError("A product needs a name.", "PRODUCT_NAME_REQUIRED", 400);
      return { action: "edit", url, name, tagline: cleanText(body.tagline, 200) };
    }
    case "add": {
      const name = cleanText(body.name, 80);
      if (!name) throw new CiValidationError("A product needs a name.", "PRODUCT_NAME_REQUIRED", 400);
      return { action: "add", url, name, tagline: cleanText(body.tagline, 200) };
    }
    default:
      throw new CiValidationError("Unknown product action.", "PRODUCT_ACTION_INVALID", 400);
  }
}

export async function applyProductAction(db: D1Database, companyId: string, input: ProductAction, now = new Date().toISOString()) {
  const key = productUrlKey(input.url);
  const existing = await db.prepare("SELECT state, name, tagline FROM ci_company_product_overrides WHERE company_id = ? AND url_key = ?")
    .bind(companyId, key).first<{ state: ProductOverrideState; name: string | null; tagline: string | null }>();
  const upsert = (state: ProductOverrideState, name: string | null, tagline: string | null, reason: ProductExclusionReason | null) => db.prepare(`
    INSERT INTO ci_company_product_overrides (company_id, url_key, url, state, name, tagline, reason, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (company_id, url_key) DO UPDATE SET url = excluded.url, state = excluded.state, name = excluded.name,
      tagline = excluded.tagline, reason = excluded.reason, updated_at = excluded.updated_at
  `).bind(companyId, key, input.url, state, name, tagline, reason, now).run();
  switch (input.action) {
    case "exclude":
      // Removing a product a person added just deletes it; a scanned one keeps any manual name for restore.
      if (existing?.state === "added") {
        await db.prepare("DELETE FROM ci_company_product_overrides WHERE company_id = ? AND url_key = ?").bind(companyId, key).run();
        return;
      }
      await upsert("excluded", existing?.name ?? null, existing?.tagline ?? null, input.reason);
      return;
    case "restore":
      if (!existing) return;
      if (existing.name || existing.tagline) await upsert("edited", existing.name, existing.tagline, null);
      else await db.prepare("DELETE FROM ci_company_product_overrides WHERE company_id = ? AND url_key = ?").bind(companyId, key).run();
      return;
    case "edit":
      await upsert(existing?.state === "added" ? "added" : "edited", input.name, input.tagline, null);
      return;
    case "add":
      await upsert("added", input.name, input.tagline, null);
  }
}
