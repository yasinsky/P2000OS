import assert from "node:assert/strict";
import test from "node:test";
import { applyProductAction, isExcludedUrl, parseProductAction, productUrlKey, type ProductOverride } from "../lib/competitive-intelligence/company-product-overrides";
import { deriveCompanyProductSet } from "../lib/competitive-intelligence/company-products";
import { collectCompanyProfileDocuments } from "../lib/competitive-intelligence/profile-scan";

const base = {
  companyName: "Tangelo",
  productUrls: [],
  manifest: [
    { url: "https://tangelo-software.com/products/annual-reporting", sourceClass: "corporate_website" as const },
    { url: "https://tangelo-software.com/products/minneola-tangelo-bag", sourceClass: "corporate_website" as const },
  ],
  evidence: [],
};
const override = (patch: Partial<ProductOverride> & { url: string }): ProductOverride => ({ urlKey: productUrlKey(patch.url), state: "excluded", name: null, tagline: null, reason: "wrong_company", ...patch });

test("excluded products leave the list but stay restorable; edits and additions apply", () => {
  const set = deriveCompanyProductSet({
    ...base,
    overrides: [
      override({ url: "https://www.tangelo-software.com/products/minneola-tangelo-bag/" }),
      override({ url: "https://tangelo-software.com/products/annual-reporting", state: "edited", name: "Annual reports", tagline: "Our wording." , reason: null }),
      override({ url: "https://tangelo-software.com/solutions", state: "added", name: "Solutions hub", reason: null }),
    ],
  });
  assert.deepEqual(set.products.map((product) => [product.name, product.tagline, product.edited ?? false, product.manual ?? false]).sort(), [
    ["Annual reports", "Our wording.", true, false],
    ["Solutions hub", null, false, true],
  ]);
  assert.deepEqual(set.excluded.map((item) => [item.url.includes("minneola"), item.reason]), [[true, "wrong_company"]]);
});

test("an exclusion covers pages below it", () => {
  const keys = new Set([productUrlKey("https://acme.com/products/bag")]);
  assert.equal(isExcludedUrl(keys, "https://www.acme.com/products/bag/details"), true);
  assert.equal(isExcludedUrl(keys, "https://acme.com/products/bagpipe"), false);
});

test("actions validate and persist: exclude, edit survives restore, adding then excluding deletes", async () => {
  assert.throws(() => parseProductAction({ action: "exclude", url: "https://a.com/p" }), /why/);
  assert.throws(() => parseProductAction({ action: "edit", url: "https://a.com/p", name: " " }), /name/);
  const rows = new Map<string, Record<string, unknown>>();
  const db = {
    prepare: (sql: string) => ({ bind: (...args: unknown[]) => ({
      first: async () => rows.get(String(args[1])) ?? null,
      run: async () => {
        if (/^\s*DELETE/.test(sql)) rows.delete(String(args[1]));
        else rows.set(String(args[1]), { state: args[3], name: args[4], tagline: args[5] });
      },
    }) }),
  } as unknown as D1Database;
  const url = "https://a.com/p";
  await applyProductAction(db, "c1", parseProductAction({ action: "edit", url, name: "Mine" }));
  await applyProductAction(db, "c1", parseProductAction({ action: "exclude", url, reason: "not_relevant" }));
  assert.equal(rows.get("a.com/p")?.state, "excluded");
  await applyProductAction(db, "c1", parseProductAction({ action: "restore", url }));
  assert.deepEqual([rows.get("a.com/p")?.state, rows.get("a.com/p")?.name], ["edited", "Mine"]);
  await applyProductAction(db, "c1", parseProductAction({ action: "add", url: "https://a.com/q", name: "New" }));
  await applyProductAction(db, "c1", parseProductAction({ action: "exclude", url: "https://a.com/q", reason: "not_relevant" }));
  assert.equal(rows.has("a.com/q"), false);
});

test("discovery skips excluded product pages", async () => {
  const requested: string[] = [];
  const page = (title: string) => `<html><head><title>${title}</title></head><body><main>${`${title} content. `.repeat(40)}</main></body></html>`;
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    const body = url.endsWith("acme.com/") || url.endsWith("acme.com")
      ? `<html><head><title>Acme</title></head><body><a href="/products/bag">Bag</a><a href="/products/widget">Widget</a><p>${"Acme makes things. ".repeat(40)}</p></body></html>`
      : page(url);
    return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
  }) as typeof fetch;
  await collectCompanyProfileDocuments("https://acme.com", {
    fetcher,
    probeConventionalPaths: false,
    excludedProductKeys: new Set(["acme.com/products/bag"]),
    productUrls: ["https://acme.com/products/bag", "https://acme.com/products/widget"],
  }).catch(() => undefined);
  assert.equal(requested.some((url) => url.includes("/products/bag")), false);
  assert.equal(requested.some((url) => url.includes("/products/widget")), true);
});
