"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import {
  DEFAULT_SCOPE, SCOPE_PARAM, companyColor, parseScope, scopeIds, serializeScope, toggleCompany,
  type Scope, type ScopeCompany,
} from "../../lib/scope";
import { icons } from "./icons";
import { ActivityIndicator } from "./activity-indicator";
import { DossierDialog } from "./dossier-dialog";
import { SelfPrompt } from "./self-prompt";
import { ThemeToggle } from "./theme-toggle";

// Sub-pages that live under a rail view keep that view's rail item highlighted.
// Order matters: the briefing sits under a company URL but belongs to Context.
const sections: { href: string; label: string; match: RegExp }[] = [
  { href: "/dataset", label: "Dataset", match: /^\/(dataset|personas)(\/|$)|^\/competitive-intelligence\/companies\/[^/]+\/?$/ },
  { href: "/exploration", label: "Exploration", match: /^\/(exploration|competitive-intelligence\/evidence\/[^/]+)(\/|$)/ },
  { href: "/context", label: "Context", match: /^\/(context|customer-journey|competitive-intelligence\/(insights|briefs|personas)(\/|$)|competitive-intelligence\/companies\/[^/]+\/briefing)/ },
  { href: "/regulators", label: "Regulators", match: /^\/regulators(\/|$)/ },
  { href: "/dashboards", label: "Dashboards", match: /^\/(dashboards|competitive-intelligence\/issues)(\/|$)/ },
  { href: "/settings", label: "Settings", match: /^\/(settings|email-intake|competitive-intelligence\/release-notes)(\/|$)/ },
];

export function railSectionFor(pathname: string) {
  return sections.find((section) => section.match.test(pathname));
}

const navigation = [
  { href: "/dataset", label: "Dataset", icon: icons.dataset },
  { href: "/exploration", label: "Exploration", icon: icons.exploration },
  { href: "/context", label: "Context", icon: icons.context },
  { href: "/regulators", label: "Regulators", icon: icons.regulators },
];

function withScope(href: string, scopeParam: string | null) {
  return scopeParam ? `${href}?${SCOPE_PARAM}=${encodeURIComponent(scopeParam)}` : href;
}

function ScopeControl({ companies }: { companies: ScopeCompany[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const scope = parseScope(searchParams.get(SCOPE_PARAM));
  const hasSelf = companies.some((company) => company.self);
  const selected = new Set(scopeIds(scope, companies));

  function apply(next: Scope) {
    const params = new URLSearchParams(searchParams.toString());
    const serialized = serializeScope(next);
    if (serialized) params.set(SCOPE_PARAM, serialized);
    else params.delete(SCOPE_PARAM);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }

  const modes: { id: Scope["mode"]; label: string }[] = [
    { id: "all", label: "All" },
    ...(hasSelf ? [{ id: "others" as const, label: "Competitors only" }] : []),
  ];

  return (
    <div role="group" aria-label="Company scope" className="flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-subtle p-1">
      {modes.map((mode) => (
        <button
          key={mode.id}
          type="button"
          role="radio"
          aria-checked={scope.mode === mode.id}
          onClick={() => apply(mode.id === "all" ? DEFAULT_SCOPE : { mode: "others", ids: [] })}
          className={`shrink-0 rounded-full px-3 py-1 text-sm ${scope.mode === mode.id ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
        >
          {mode.label}
        </button>
      ))}
      {companies.length ? <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-line-strong" /> : null}
      {companies.map((company) => {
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
            {company.self ? <span className="rounded bg-brand-tint px-1 text-[10px] font-medium text-brand-ink">You</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function RailLink({ href, label, icon, active, scopeParam }: { href: string; label: string; icon: ReactNode; active: boolean; scopeParam: string | null }) {
  return (
    <Link
      href={withScope(href, scopeParam)}
      aria-current={active ? "page" : undefined}
      className="flex flex-1 flex-col items-center gap-1 py-2 text-[11px] md:flex-none md:py-1.5"
    >
      <span className={`flex h-8 w-14 items-center justify-center rounded-full ${active ? "bg-brand-tint text-brand-ink" : "text-ink-muted"}`}>{icon}</span>
      <span className={active ? "font-medium text-ink" : "text-ink-muted"}>{label}</span>
    </Link>
  );
}

function RailNav() {
  const pathname = usePathname();
  const scopeParam = serializeScope(parseScope(useSearchParams().get(SCOPE_PARAM)));
  return (
    <nav
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface md:inset-y-0 md:right-auto md:w-20 md:flex-col md:items-center md:border-r md:border-t-0 md:pt-4"
    >
      <Link href="/" aria-label="PMM OS home" className="mb-4 hidden size-10 items-center justify-center rounded-xl bg-brand font-medium text-on-brand md:flex">D</Link>
      {navigation.map((item) => (
        <RailLink key={item.href} {...item} active={railSectionFor(pathname)?.href === item.href} scopeParam={scopeParam} />
      ))}
      <div className="md:mt-auto md:pb-4">
        <RailLink href="/dashboards" label="Dashboards" icon={icons.dashboards} active={railSectionFor(pathname)?.href === "/dashboards"} scopeParam={scopeParam} />
        <ThemeToggle />
        <RailLink href="/settings" label="Settings" icon={icons.settings} active={railSectionFor(pathname)?.href === "/settings"} scopeParam={scopeParam} />
      </div>
    </nav>
  );
}

export function RailShell({ companies, children }: { companies: ScopeCompany[]; children: ReactNode }) {
  const pathname = usePathname();
  const current = railSectionFor(pathname);
  return (
    <div className="rail-app min-h-screen pb-20 md:pb-0 md:pl-20">
      <Suspense fallback={null}><RailNav /></Suspense>
      <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface/90 px-4 py-3 backdrop-blur md:px-6">
        <p className="text-lg font-medium text-ink">Market dossier{current ? ` · ${current.label}` : ""}</p>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
          <ActivityIndicator />
          <Suspense fallback={null}><ScopeControl companies={companies} /></Suspense>
          <Suspense fallback={null}><DossierDialog /></Suspense>
        </div>
      </header>
      <SelfPrompt companies={companies} />
      <main className="p-4 md:p-6">{children}</main>
    </div>
  );
}
