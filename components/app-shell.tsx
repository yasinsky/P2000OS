"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { CompetitiveIntelligenceTaskBar } from "./competitive-intelligence-task-bar";

const competitiveNavigation = [
  { href: "/competitive-intelligence", label: "Overview", mark: "⌂", exact: true },
  { href: "/competitive-intelligence/briefing", label: "Briefing", mark: "◆" },
  { href: "/competitive-intelligence/companies", label: "Companies", mark: "◎" },
  { href: "/competitive-intelligence/evidence", label: "Evidence", mark: "▤" },
  { href: "/competitive-intelligence/personas", label: "Persona lens", mark: "◉" },
  { href: "/competitive-intelligence/insights", label: "Insights", mark: "↗" },
  { href: "/competitive-intelligence/briefs", label: "Briefs", mark: "◇" },
  { href: "/competitive-intelligence/sources", label: "Sources", mark: "⌁" },
  { href: "/competitive-intelligence/issues", label: "Issue Center", mark: "!" },
  { href: "/email-intake", label: "Email Intake", mark: "✉" },
  { href: "/settings", label: "Settings", mark: "⚙" },
];

export function AppShell({
  children,
  competitiveStatus,
}: {
  children: ReactNode;
  status: {
    connected: boolean;
    projectName: string;
    environment: string | null;
    freshness: string;
    telemetryStatus: "operational" | "degraded" | "no_data";
    unmappedAttempts: number;
  };
  competitiveStatus: { connected: boolean; companies: number; freshness: string; unresolved: number };
  emailIntakeStatus: { connected: boolean; emails: number; unresolved: number };
}) {
  const pathname = usePathname();
  const personas = pathname === "/personas" || pathname.startsWith("/personas/");
  const journey = pathname === "/customer-journey";
  const competitive = pathname === "/competitive-intelligence" || pathname.startsWith("/competitive-intelligence/")
    || pathname === "/email-intake" || pathname.startsWith("/email-intake/");
  // Detail pages and the Issue Center render inside the rail shell (app/(rail)/competitive-intelligence).
  const inRailShell = /^\/competitive-intelligence\/(companies|evidence|insights|briefs)\/[^/]+$/.test(pathname)
    || pathname === "/competitive-intelligence/issues";
  if (inRailShell || (!competitive && !personas && !journey)) return <>{children}</>;
  // Focus mode: a distraction-free reading view for one company's brief,
  // which has its own "Open full company workspace" exit link. The
  // /competitive-intelligence/briefing picker (the list of companies with a
  // ready briefing) is a navigation hub, not a reading view, and has no such
  // exit link -- it must keep the full sidebar or the user gets stuck there.
  const isBriefingMode = /^\/competitive-intelligence\/companies\/[^/]+\/briefing$/.test(pathname);
  const isBriefingRoute = isBriefingMode || pathname === "/competitive-intelligence/briefing";
  const navItems = personas || journey ? [
    { href: "/personas", label: "Persona library", mark: "◉", exact: true },
    { href: "/personas/sources", label: "Source library", mark: "▤" },
    { href: "/customer-journey", label: "Customer Journey", mark: "⌁" },
    { href: "/competitive-intelligence/personas", label: "Persona lens", mark: "↗" },
  ] : isBriefingMode
    ? competitiveNavigation.filter((item) => item.label === "Overview" || item.label === "Briefing")
    : competitiveNavigation;
  const moduleHref = personas || journey ? "/personas" : "/competitive-intelligence";
  const moduleName = journey ? "Customer Journey" : personas ? "Personas" : "Market dossier";
  const moduleMark = journey ? "CJ" : personas ? "PE" : "MD";
  const moduleTagline = personas || journey ? "Know the people." : "Evidence into insight.";
  const moduleCurrent = competitiveStatus.connected;
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link href={moduleHref} className="brand" aria-label={`${moduleName} overview`}>
          <span className="brand-mark">{moduleMark}</span>
          <span><strong>{moduleName}</strong><small>{moduleTagline}</small></span>
        </Link>
        <nav className="primary-nav" aria-label="Primary navigation">
          {navItems.map((item) => {
            const active = item.label === "Briefing"
              ? isBriefingRoute
              : "exact" in item && item.exact ? pathname === item.href : pathname.startsWith(item.href);
            return <Link key={item.href} href={item.href} className={active ? "nav-link active" : "nav-link"}><span aria-hidden="true">{item.mark}</span>{item.label}</Link>;
          })}
        </nav>
        <div className="sidebar-foot">
          {personas || journey ? <><div className="project-chip">Shared buyer knowledge</div><p>Sources → review → insight</p></> : <>
          <div className="project-chip"><span className={moduleCurrent ? "status-dot" : "status-dot status-dot-warning"} />{competitiveStatus.companies} / 10 companies</div>
          <p>{competitiveStatus.unresolved ? `${competitiveStatus.unresolved} current issues need attention` : `Latest check ${competitiveStatus.freshness}`}</p>
          </>}
        </div>
      </aside>
      <div className="content-shell">
        <header className="topbar">
          <Link href="/" className="os-home-link">← PMM OS</Link>
          <div className="mobile-brand"><span className="brand-mark">{moduleMark}</span><strong>{moduleName}</strong></div>
          <div className="topbar-status">{personas || journey ? "Persona knowledge · v1" : <><span className={moduleCurrent ? "status-dot" : "status-dot status-dot-warning"} />{moduleCurrent ? "Evidence repository connected" : "Evidence repository unavailable"}</>}</div>
        </header>
        {competitive && !isBriefingMode ? <CompetitiveIntelligenceTaskBar /> : null}
        <main className="main-content">
          {pathname.startsWith("/email-intake") ? (
            <nav className="ci-portfolio-tabs" aria-label="Email Intake navigation">
              {[
                { href: "/email-intake", label: "Inbox" },
                { href: "/email-intake/search", label: "Evidence" },
                { href: "/email-intake/review", label: "Issues" },
                { href: "/email-intake/settings", label: "Settings" },
              ].map((item) => <Link key={item.href} href={item.href} className={pathname === item.href ? "active" : ""} aria-current={pathname === item.href ? "page" : undefined}>{item.label}</Link>)}
            </nav>
          ) : null}
          {children}
        </main>
      </div>
    </div>
  );
}
