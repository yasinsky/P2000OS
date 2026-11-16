"use client";

import { useState, type ReactNode } from "react";
import type { CompanyProduct } from "../../lib/competitive-intelligence/company-products";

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

/**
 * The company profile, read first. Identity (name, website, legal entities) and products
 * are shown as chips; products come from the site's own product section, each with the
 * page's tagline. Nothing here is a text field until the pencil is pressed, so the page
 * reads as a profile, not as a form. Fields without a value are left out.
 */
export function CompanyProfileCard({ company, products, editable, lockedMessage, editor }: {
  company: { name: string; websiteUrl: string | null; legalEntities: string[]; socialUrls: string[]; notes: string | null };
  products: CompanyProduct[];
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
        {products.length ? (
          <div className="min-w-0">
            <dt className="mb-1.5 text-xs font-medium text-ink-muted">Products · from the website&apos;s product section</dt>
            <dd className="grid items-start gap-2 sm:grid-cols-2">
              {products.map((product) => (
                <a key={product.url} href={product.url} target="_blank" rel="noreferrer" title={product.url} className="block min-w-0 rounded-2xl bg-subtle px-3 py-2 hover:ring-1 hover:ring-line-strong">
                  <span className="block truncate text-sm font-medium text-ink">{product.name} <span aria-hidden="true" className="text-xs font-normal text-ink-muted">↗</span></span>
                  {product.tagline ? <span className="mt-0.5 line-clamp-2 block text-xs text-ink-muted">{product.tagline}</span> : null}
                </a>
              ))}
            </dd>
          </div>
        ) : null}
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
