"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import {
  DEFAULT_SCOPE, SCOPE_PARAM, canonicalScope, companyColor, companyScopeApplies, parseScope, scopeIds, serializeScope, toggleCompany,
  type Scope, type ScopeCompany,
} from "../../lib/scope";
import { icons } from "./icons";
import { ActivityIndicator } from "./activity-indicator";
import { ThemeToggle } from "./theme-toggle";
import { Modal } from "./interactive";
import { ToastProvider, TOAST_SAFE_AREA } from "./toast";

// Sub-pages that live under a rail view keep that view's rail item highlighted.
// Order matters: the briefing sits under a company URL but belongs to Context.
const sections: { href: string; label: string; match: RegExp }[] = [
  { href: "/dataset", label: "Dataset", match: /^\/(dataset|personas|regulators)(\/|$)|^\/competitive-intelligence\/companies\/[^/]+\/?$/ },
  { href: "/exploration", label: "Exploration", match: /^\/(exploration|competitive-intelligence\/evidence\/[^/]+)(\/|$)/ },
  { href: "/context", label: "Context", match: /^\/(context|customer-journey|competitive-intelligence\/(insights|briefs|personas)(\/|$)|competitive-intelligence\/companies\/[^/]+\/briefing)/ },
  { href: "/dashboards", label: "Dashboards", match: /^\/(dashboards|competitive-intelligence\/issues)(\/|$)/ },
  { href: "/settings", label: "Settings", match: /^\/(settings|email-intake|competitive-intelligence\/release-notes)(\/|$)/ },
];

export function railSectionFor(pathname: string, params?: Pick<URLSearchParams, "get">) {
  // Ownership belongs to the view, independently of its return destination.
  if (/^\/competitive-intelligence\/companies\/[^/]+\/?$/.test(pathname) && params?.get("tab") === "dossier") {
    return sections.find((section) => section.href === "/context");
  }
  return sections.find((section) => section.match.test(pathname));
}

const navigation = [
  { href: "/dataset", label: "Dataset", icon: icons.dataset },
  { href: "/exploration", label: "Exploration", icon: icons.exploration },
  { href: "/context", label: "Context", icon: icons.context },
];

function withScope(href: string, scopeParam: string | null, market?: string | null) {
  const params = new URLSearchParams();
  if (scopeParam) params.set(SCOPE_PARAM, scopeParam);
  if (market === "0") params.set("market", "0");
  return params.size ? `${href}?${params}` : href;
}

function ScopeControl({ companies, available }: { companies: ScopeCompany[]; available: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const rawScope = searchParams.get(SCOPE_PARAM);
  const scope = canonicalScope(parseScope(rawScope), companies);
  const [legacyNotice, setLegacyNotice] = useState(rawScope === "others");
  const selected = new Set(scopeIds(scope, companies));
  const serialized = serializeScope(scope);

  useEffect(() => {
    if (rawScope !== "others" || !available) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set(SCOPE_PARAM, serialized ?? "none");
    router.replace(`${pathname}?${params}`);
  }, [rawScope, serialized, searchParams, pathname, router, available]);

  function apply(next: Scope) {
    const params = new URLSearchParams(searchParams.toString());
    for (const key of ["page", "archivePage", "insightPage", "evidencePage"]) params.delete(key);
    const serialized = serializeScope(next);
    if (serialized) params.set(SCOPE_PARAM, serialized);
    else params.delete(SCOPE_PARAM);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }

  if (!companyScopeApplies(pathname, searchParams.get("tab"))) return null;
  if (!available) return <p role="status" className="text-xs text-warning">Company filters unavailable. Reload to retry; your selection has not changed.</p>;

  return (
    <div className="min-w-0 max-w-full">
    <div role="group" aria-label="Company scope" className="flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-subtle p-1">
        <button
          type="button"
          aria-pressed={scope.mode === "all"}
          onClick={() => apply(DEFAULT_SCOPE)}
          className={`shrink-0 rounded-full px-3 py-1 text-sm ${scope.mode === "all" ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
        >
          {scope.mode === "all" ? "All" : "Reset to all"}
        </button>
      {companies.length ? <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-line-strong" /> : null}
      {companies.filter((company) => company.status !== "archived" || selected.has(company.id) && scope.mode === "custom").map((company) => {
        const on = scope.mode === "custom" && selected.has(company.id);
        return (
          <button
            key={company.id}
            type="button"
            aria-pressed={on}
            onClick={() => apply(toggleCompany(scope, company.id, companies))}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-sm ${on ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
          >
            <span aria-hidden="true" className="size-2 rounded-full" style={{ background: companyColor(company.id) }} />
            {company.name}
            {company.status === "archived" ? <span className="text-xs">Archived</span> : null}
            {company.self ? <span className="rounded bg-brand-tint px-1 text-[10px] font-medium text-brand-ink">You</span> : null}
          </button>
        );
      })}
    </div>
    {scope.mode === "custom" && !selected.size ? <p role="status" className="mt-1 text-xs text-warning">No matching companies. Reset to all or select a company.</p> : null}
    {legacyNotice ? <p role="status" className="mt-1 text-xs text-ink-muted">Saved competitor filter converted to a company selection. <button type="button" onClick={() => setLegacyNotice(false)} className="underline">Dismiss</button></p> : null}
    </div>
  );
}

function RailLink({ href, label, icon, active, scopeParam }: { href: string; label: string; icon: ReactNode; active: boolean; scopeParam: string | null }) {
  const market = useSearchParams().get("market");
  return (
    <Link prefetch={false}
      href={withScope(href, scopeParam, market)}
      aria-current={active ? "page" : undefined}
      className="flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px] focus-visible:outline-2 focus-visible:outline-brand md:h-auto md:flex-none md:py-1.5"
    >
      <span className={`flex h-8 w-14 items-center justify-center rounded-full ${active ? "bg-brand-tint text-brand-ink" : "text-ink-muted"}`}>{icon}</span>
      <span className={active ? "font-medium text-ink" : "text-ink-muted"}>{label}</span>
    </Link>
  );
}

function RailNav() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const scopeParam = serializeScope(parseScope(searchParams.get(SCOPE_PARAM)));
  const market = searchParams.get("market");
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = ["/dashboards", "/settings"].includes(railSectionFor(pathname, searchParams)?.href ?? "");
  return (
    <>
    <nav
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:inset-y-0 md:right-auto md:w-20 md:flex-col md:items-center md:border-r md:border-t-0 md:pb-0 md:pt-4"
    >
      <Link prefetch={false} href="/" aria-label="PMM OS home" className="mb-4 hidden size-10 items-center justify-center rounded-xl bg-brand font-medium text-on-brand md:flex">D</Link>
      {navigation.map((item) => (
        <RailLink key={item.href} {...item} active={railSectionFor(pathname, searchParams)?.href === item.href} scopeParam={scopeParam} />
      ))}
      <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)} className="flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px] focus-visible:outline-2 focus-visible:outline-brand md:hidden">
        <span aria-hidden="true" className={`flex h-8 w-14 items-center justify-center rounded-full text-lg ${moreActive ? "bg-brand-tint text-brand-ink" : "text-ink-muted"}`}>...</span>
        <span className={moreActive ? "font-medium text-ink" : "text-ink-muted"}>More</span>
      </button>
      <div className="hidden md:mt-auto md:flex md:flex-col md:items-center md:pb-4">
        <RailLink href="/dashboards" label="Dashboards" icon={icons.dashboards} active={railSectionFor(pathname, searchParams)?.href === "/dashboards"} scopeParam={scopeParam} />
        <ThemeToggle />
        <RailLink href="/settings" label="Settings" icon={icons.settings} active={railSectionFor(pathname, searchParams)?.href === "/settings"} scopeParam={scopeParam} />
      </div>
    </nav>
    <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="More navigation">
      <nav aria-label="More destinations" className="flex flex-col gap-2">
        <Link prefetch={false} href={withScope("/dashboards", scopeParam, market)} onClick={() => setMoreOpen(false)} aria-current={railSectionFor(pathname, searchParams)?.href === "/dashboards" ? "page" : undefined} className="rounded-lg p-3 text-brand-ink hover:bg-subtle">Dashboards</Link>
        <Link prefetch={false} href={withScope("/settings", scopeParam, market)} onClick={() => setMoreOpen(false)} aria-current={railSectionFor(pathname, searchParams)?.href === "/settings" ? "page" : undefined} className="rounded-lg p-3 text-brand-ink hover:bg-subtle">Settings</Link>
      </nav>
      <ThemeToggle />
    </Modal>
    </>
  );
}

function SectionHeading() {
  const pathname = usePathname();
  const params = useSearchParams();
  return <>{railSectionFor(pathname, params)?.label ?? "PMM OS"}</>;
}

export function RailShell({ companies, scopeAvailable = true, children }: { companies: ScopeCompany[]; scopeAvailable?: boolean; children: ReactNode }) {
  return (
    <ToastProvider>
    <div className="rail-app min-h-screen pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0 md:pl-20">
      <Suspense fallback={null}><RailNav /></Suspense>
      <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface/90 px-4 py-3 backdrop-blur md:px-6">
        <p className="text-lg font-medium text-ink"><Suspense fallback="PMM OS"><SectionHeading /></Suspense></p>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
          <ActivityIndicator />
          <Suspense fallback={null}><ScopeControl companies={companies} available={scopeAvailable} /></Suspense>
        </div>
      </header>
      {/* The bottom strip is reserved for the status message (see ToastProvider). */}
      <main className="min-w-0 p-4 md:p-6" style={{ paddingBottom: `calc(${TOAST_SAFE_AREA} + 1rem)` }}>{children}</main>
    </div>
    </ToastProvider>
  );
}
