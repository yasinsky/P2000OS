"use client";

import { useState, type ReactNode } from "react";
import type { CompanyProduct, ExcludedProduct } from "../../lib/competitive-intelligence/company-products";
import { useApiAction } from "../competitive-intelligence-actions";

function host(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function socialName(url: string) {
  const name = host(url).split(".").slice(-2, -1)[0] ?? host(url);
  return name === "x" ? "X" : name.charAt(0).toUpperCase() + name.slice(1);
}

const chip = "inline-flex max-w-full items-center gap-1 rounded-full bg-subtle px-3 py-1 text-sm text-ink";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="mb-1.5 text-xs font-medium text-ink-muted">{label}</dt>
      <dd className="flex flex-wrap gap-2">{children}</dd>
    </div>
  );
}

function PencilIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.6 3.6a1.7 1.7 0 0 1 2.4 2.4L7 15l-3.2.8L4.6 12.6l9-9Z" />
      <path d="m12.4 4.8 2.4 2.4" />
    </svg>
  );
}

const SOURCE_NAMES: Record<string, string> = { website: "website", support: "support site", upload: "uploaded files", release_notes: "release notes", email: "emails" };
const SOURCE_ORDER = ["website", "support", "upload", "release_notes", "email"];

function joinNames(names: string[]) {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
}

/** Where a product was found, when that adds to what the tile says: every place that names it, or the one place when it is not the website. */
function sourceLabel(product: CompanyProduct) {
  const sources = product.sources ?? [];
  const names = SOURCE_ORDER.filter((source) => sources.includes(source as never)).map((source) => SOURCE_NAMES[source]!);
  if (sources.includes("manual")) return names.length ? `Added manually · also ${names.length === 1 && names[0] === "support site" ? "on the support site" : `in ${joinNames(names)}`}` : null;
  if (names.length === 1) return sources[0] === "website" ? null : `${names[0]!.replace(/^./, (c) => c.toUpperCase())} only`;
  if (names.length > 1) return joinNames(names).replace(/^./, (c) => c.toUpperCase());
  return null;
}

const hasPage = (product: CompanyProduct) => !product.sources?.length || product.sources.some((source) => source === "website" || source === "support" || source === "manual");

const isSupportOnly = (product: CompanyProduct) => product.sources?.length === 1 && product.sources[0] === "support";

function ReadSupportSite({ companyId, hasSupport }: { companyId: string; hasSupport: boolean }) {
  const { act, pending, message } = useApiAction();
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
      <button type="button" disabled={pending} className="text-brand-ink hover:underline" onClick={() => void act(`/api/v1/competitive-intelligence/companies/${companyId}/support-site`, {}, { success: hasSupport ? "Support site read again." : "Support site read." })}>
        {pending ? "Reading the support site…" : hasSupport ? "Read the support site again" : "Read the support site for more products and features"}
      </button>
      {message ? <span role="status" className="text-ink-muted">{message}</span> : null}
    </div>
  );
}

function ProductTile({ product, companyId, editable }: { product: CompanyProduct; companyId: string; editable: boolean }) {
  const { act, pending, message } = useApiAction();
  const [mode, setMode] = useState<"view" | "edit" | "hide">("view");
  const endpoint = `/api/v1/competitive-intelligence/companies/${companyId}/products`;
  const send = (body: Record<string, unknown>, success: string) => act(endpoint, { url: product.url, ...body }, { success, onSuccess: () => setMode("view") });
  if (mode === "edit") {
    return (
      <form
        className="min-w-0 space-y-2 rounded-2xl bg-subtle px-3 py-2"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void send({ action: "edit", name: form.get("name"), tagline: form.get("tagline") }, "Product updated. Scans will not overwrite it.");
        }}
      >
        <input name="name" required maxLength={80} defaultValue={product.name} aria-label="Product name" className="w-full text-sm" />
        <textarea name="tagline" rows={2} maxLength={200} defaultValue={product.tagline ?? ""} aria-label="Product description" placeholder="One-line description" className="w-full text-xs" />
        <div className="flex gap-3 text-xs">
          <button type="submit" disabled={pending} className="font-medium text-brand-ink hover:underline">{pending ? "Saving…" : "Save"}</button>
          <button type="button" className="text-ink-muted hover:underline" onClick={() => setMode("view")}>Cancel</button>
        </div>
      </form>
    );
  }
  return (
    <div className="min-w-0 rounded-2xl bg-subtle px-3 py-2 hover:ring-1 hover:ring-line-strong">
      {hasPage(product) ? (
        <a href={product.url} target="_blank" rel="noreferrer" title={product.url} className="block min-w-0">
          <span className="block truncate text-sm font-medium text-ink">{product.name} <span aria-hidden="true" className="text-xs font-normal text-ink-muted">↗</span></span>
          {product.tagline ? <span className="mt-0.5 line-clamp-2 block text-xs text-ink-muted">{product.tagline}</span> : null}
        </a>
      ) : (
        <div className="min-w-0">
          <span className="block truncate text-sm font-medium text-ink">{product.name}</span>
          {product.tagline ? <span className="mt-0.5 line-clamp-2 block text-xs text-ink-muted">{product.tagline}</span> : null}
        </div>
      )}
      {sourceLabel(product) ? <span className="mt-1 block text-[11px] text-ink-muted" title={product.foundIn?.length ? `Named in ${product.foundIn.join(", ")}` : undefined}>{sourceLabel(product)}</span> : null}
      {(product.edited || product.manual) && !(product.manual && sourceLabel(product)) ? <span className="mt-1 block text-[11px] text-ink-muted">{product.manual ? "Added manually" : "Edited manually"}</span> : null}
      {editable && mode === "hide" ? (
        <div className="mt-2 space-y-1 text-xs">
          <p className="text-ink-muted">Hide this product and keep it out of discovery:</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <button type="button" disabled={pending} className="font-medium text-brand-ink hover:underline" onClick={() => void send({ action: "exclude", reason: "wrong_company" }, "Product hidden: not this company.")}>Not this company</button>
            <button type="button" disabled={pending} className="font-medium text-brand-ink hover:underline" onClick={() => void send({ action: "exclude", reason: "not_relevant" }, "Product hidden: not relevant to the analysis.")}>Not relevant</button>
            <button type="button" className="text-ink-muted hover:underline" onClick={() => setMode("view")}>Cancel</button>
          </div>
        </div>
      ) : editable ? (
        <div className="mt-1.5 flex gap-3 text-xs">
          <button type="button" className="text-brand-ink hover:underline" onClick={() => setMode("edit")}>Edit</button>
          <button type="button" className="text-brand-ink hover:underline" onClick={() => setMode("hide")}>Hide…</button>
        </div>
      ) : null}
      {message ? <p className="mt-1 text-xs text-danger" role="status">{message}</p> : null}
    </div>
  );
}

function HiddenProducts({ items, companyId, editing }: { items: ExcludedProduct[]; companyId: string; editing: boolean }) {
  const { act, pending } = useApiAction();
  if (!items.length || !editing) return null;
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-xs text-ink-muted">Hidden products ({items.length}) · kept out of discovery and analysis</summary>
      <ul className="mt-2 space-y-1">
        {items.map((item) => (
          <li key={item.url} className="flex items-center justify-between gap-3 text-xs">
            <span className="min-w-0 truncate" title={item.url}>{item.name} <span className="text-ink-muted">· {item.reason === "wrong_company" ? "not this company" : "not relevant"}</span></span>
            <button type="button" disabled={pending} className="shrink-0 text-brand-ink hover:underline" onClick={() => void act(`/api/v1/competitive-intelligence/companies/${companyId}/products`, { action: "restore", url: item.url }, { success: "Product restored." })}>Restore</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function AddProduct({ companyId }: { companyId: string }) {
  const { act, pending, message } = useApiAction();
  const [open, setOpen] = useState(false);
  const [siblings, setSiblings] = useState<Array<{ url: string; name: string }>>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [looking, setLooking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const endpoint = `/api/v1/competitive-intelligence/companies/${companyId}/products`;
  // One added link is enough: the pages beside it, named like products, are offered next.
  async function lookForSiblings(url: string) {
    setLooking(true);
    setNote(null);
    try {
      const response = await fetch(`${endpoint}/siblings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
      const data = (await response.json().catch(() => ({}))) as { siblings?: Array<{ url: string; name: string }>; error?: string };
      if (!response.ok) setNote(data.error ?? "The pages beside it could not be read.");
      const found = response.ok ? data.siblings ?? [] : [];
      setSiblings(found);
      setChosen(new Set(found.map((item) => item.url)));
    } finally {
      setLooking(false);
    }
  }
  if (siblings.length) {
    return (
      <div className="mt-2 space-y-2 rounded-2xl bg-subtle px-3 py-2 text-xs">
        <p className="font-medium text-ink">Found {siblings.length} more {siblings.length === 1 ? "page" : "pages"} beside it. Add the ones that are products:</p>
        <ul className="grid gap-1 sm:grid-cols-2">
          {siblings.map((item) => (
            <li key={item.url}>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={chosen.has(item.url)} onChange={(event) => setChosen((current) => { const next = new Set(current); if (event.target.checked) next.add(item.url); else next.delete(item.url); return next; })} />
                <a href={item.url} target="_blank" rel="noreferrer" className="min-w-0 truncate text-brand-ink hover:underline" title={item.url}>{item.name}</a>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex gap-3">
          <button
            type="button"
            disabled={pending || !chosen.size}
            className="font-medium text-brand-ink hover:underline"
            onClick={() => void act(endpoint, { action: "add_many", products: siblings.filter((item) => chosen.has(item.url)) }, { success: "Products added.", onSuccess: () => { setSiblings([]); setOpen(false); } })}
          >{pending ? "Adding…" : `Add ${chosen.size} selected`}</button>
          <button type="button" className="text-ink-muted hover:underline" onClick={() => setSiblings([])}>Skip</button>
        </div>
        {message ? <p className="text-danger" role="status">{message}</p> : null}
      </div>
    );
  }
  if (!open) {
    return (
      <div className="mt-2 space-y-1 text-xs">
        {note ? <p className="text-ink-muted" role="status">Product added. Sibling pages: {note}</p> : null}
        <button type="button" className="text-brand-ink hover:underline" onClick={() => { setNote(null); setOpen(true); }}>+ Add a product</button>
      </div>
    );
  }
  return (
    <form
      className="mt-2 grid gap-2 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const url = String(form.get("url") ?? "");
        void act(endpoint, { action: "add", url, name: form.get("name"), tagline: form.get("tagline") }, { success: "Product added.", onSuccess: () => { setOpen(false); void lookForSiblings(url); } });
      }}
    >
      <input name="name" required maxLength={80} placeholder="Product name" aria-label="Product name" className="text-sm" />
      <input name="url" type="url" required placeholder="https://… product page" aria-label="Product page URL" className="text-sm" />
      <input name="tagline" maxLength={200} placeholder="One-line description (optional)" aria-label="Product description" className="text-sm sm:col-span-2" />
      <div className="flex gap-3 text-xs sm:col-span-2">
        <button type="submit" disabled={pending || looking} className="font-medium text-brand-ink hover:underline">{pending ? "Adding…" : looking ? "Looking for sibling pages…" : "Add product"}</button>
        <button type="button" className="text-ink-muted hover:underline" onClick={() => setOpen(false)}>Cancel</button>
        {message ? <span className="text-danger" role="status">{message}</span> : null}
      </div>
    </form>
  );
}

/**
 * The company profile, read first. Identity (name, website, legal entities) and products
 * are shown as chips; products come from the site's own product section, each with the
 * page's tagline. Nothing here is a text field until the pencil is pressed, so the page
 * reads as a profile, not as a form. Fields without a value are left out.
 */
function ProductsField({ products, excludedProducts, companyId, editing }: { products: CompanyProduct[]; excludedProducts: ExcludedProduct[]; companyId: string; editing: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="mb-1.5 text-xs font-medium text-ink-muted">Products and features · found in more places first{editing ? "; hide any that do not belong" : ""}</dt>
      <dd>
        {products.length ? (
          <>
            <div className="grid items-start gap-2 sm:grid-cols-2">
              {products.filter((product) => !isSupportOnly(product)).map((product) => <ProductTile key={product.url} product={product} companyId={companyId} editable={editing} />)}
            </div>
            {products.some(isSupportOnly) ? (
              <>
                <p className="mb-1.5 mt-4 text-xs font-medium text-ink-muted">Only on the support site · {products.filter(isSupportOnly).length} · not on the website, so possibly retired or no longer marketed</p>
                <div className="grid items-start gap-2 sm:grid-cols-2">
                  {products.filter(isSupportOnly).map((product) => <ProductTile key={product.url} product={product} companyId={companyId} editable={editing} />)}
                </div>
              </>
            ) : null}
          </>
        ) : <p className="text-xs text-ink-muted">No products listed.</p>}
        {editing ? <ReadSupportSite companyId={companyId} hasSupport={products.some((product) => product.sources?.includes("support"))} /> : null}
        {editing ? <AddProduct companyId={companyId} /> : null}
        <HiddenProducts items={excludedProducts} companyId={companyId} editing={editing} />
      </dd>
    </div>
  );
}

export function CompanyProfileCard({ company, products, excludedProducts = [], companyId, editable, lockedMessage, editor }: {
  company: { name: string; websiteUrl: string | null; legalEntities: string[]; socialUrls: string[]; notes: string | null };
  products: CompanyProduct[];
  excludedProducts?: ExcludedProduct[];
  companyId: string;
  /** False for archived companies: the profile is read-only. */
  editable: boolean;
  lockedMessage?: string;
  /** The edit forms, rendered only after the pencil is pressed. */
  editor: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <div>
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-xs text-ink-muted">Editing the profile. Manual values are versioned and never overwritten by a scan.</p>
          <button type="button" className="text-sm font-medium text-brand-ink hover:underline" onClick={() => setEditing(false)}>Done</button>
        </div>
        {editor}
        <dl className="mt-6 border-t border-line pt-4"><ProductsField products={products} excludedProducts={excludedProducts} companyId={companyId} editing /></dl>
      </div>
    );
  }
  return (
    <div className="relative">
      {editable ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label="Edit company profile"
          title="Edit company profile"
          className="absolute right-0 top-0 inline-flex size-8 items-center justify-center rounded-full text-ink-muted hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
        >
          <PencilIcon />
        </button>
      ) : null}
      <dl className="space-y-4 pr-10">
        <Field label="Company">
          <span className={`${chip} font-medium`}>{company.name}</span>
          {company.websiteUrl ? <a href={company.websiteUrl} target="_blank" rel="noreferrer" className={`${chip} text-brand-ink hover:underline`}>{host(company.websiteUrl)} ↗</a> : null}
        </Field>
        {company.legalEntities.length ? (
          <Field label="Legal entities">
            {company.legalEntities.map((entity) => <span key={entity} className={chip}>{entity}</span>)}
          </Field>
        ) : null}
        {products.length || excludedProducts.length ? <ProductsField products={products} excludedProducts={excludedProducts} companyId={companyId} editing={false} /> : null}
        {company.socialUrls.length ? (
          <Field label="Social accounts">
            {company.socialUrls.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer" className={`${chip} text-brand-ink hover:underline`}>{socialName(url)} ↗</a>)}
          </Field>
        ) : null}
        {company.notes ? (
          <div>
            <dt className="mb-1.5 text-xs font-medium text-ink-muted">Context</dt>
            <dd className="whitespace-pre-line text-sm text-ink">{company.notes}</dd>
          </div>
        ) : null}
      </dl>
      {!editable && lockedMessage ? <p className="mt-4 text-xs text-ink-muted">{lockedMessage}</p> : null}
    </div>
  );
}
