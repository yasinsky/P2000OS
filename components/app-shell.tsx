"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { CompetitiveIntelligenceTaskBar } from "./competitive-intelligence-task-bar";
import { CostDateFilters } from "./cost-date-filters";

const costNavigation = [
  { href: "/ai-cost-center", label: "Overview", mark: "⌂" },
  { href: "/usage", label: "Usage", mark: "↗" },
  { href: "/costs", label: "Costs", mark: "$" },
  { href: "/providers", label: "Providers & Rates", mark: "◫" },
  { href: "/tools", label: "Tools & Subscriptions", mark: "◇" },
  { href: "/issues", label: "Issues", mark: "!" },
  { href: "/settings", label: "Settings", mark: "⚙" },
];

const competitiveNavigation = [
  { href: "/competitive-intelligence", label: "Overview", mark: "⌂", exact: true },
  { href: "/competitive-intelligence/companies", label: "Companies", mark: "◎" },
  { href: "/competitive-intelligence/evidence", label: "Evidence", mark: "▤" },
  { href: "/competitive-intelligence/insights", label: "Insights", mark: "↗" },
  { href: "/competitive-intelligence/briefs", label: "Briefs", mark: "◇" },
  { href: "/competitive-intelligence/sources", label: "Sources", mark: "⌁" },
  { href: "/competitive-intelligence/issues", label: "Issue Center", mark: "!" },
];

const costTopLevelPaths = new Set(costNavigation.map((item) => item.href));

export function AppShell({
  children,
  status,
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
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (pathname === "/") return <>{children}</>;
  const competitive = pathname.startsWith("/competitive-intelligence");
  const navigation = competitive ? competitiveNavigation : costNavigation;
  const moduleStatus = competitive
    ? {
        connected: competitiveStatus.connected,
        projectName: `${competitiveStatus.companies} / 10 companies`,
        environment: null,
        freshness: competitiveStatus.freshness,
      }
      : status;
  const costTelemetryCurrent =
    !competitive && status.connected && status.telemetryStatus === "operational";
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link href={competitive ? "/competitive-intelligence" : "/ai-cost-center"} className="brand" aria-label={competitive ? "Competitive Intelligence overview" : "AI Cost Lab overview"}>
          <span className="brand-mark">{competitive ? "CI" : "AI"}</span>
          <span><strong>{competitive ? "Competitive Intel" : "Cost Lab"}</strong><small>{competitive ? "Signals, explained." : "Spend, explained."}</small></span>
        </Link>
        <nav className="primary-nav" aria-label="Primary navigation">
          {navigation.map((item) => {
            const active = "exact" in item && item.exact ? pathname === item.href : pathname.startsWith(item.href);
            const query = !competitive && searchParams.size ? `?${searchParams.toString()}` : "";
            return <Link key={item.href} href={`${item.href}${query}`} className={active ? "nav-link active" : "nav-link"}><span aria-hidden="true">{item.mark}</span>{item.label}</Link>;
          })}
        </nav>
        <div className="sidebar-foot">
          <div className="project-chip"><span className={competitive ? (moduleStatus.connected ? "status-dot" : "status-dot status-dot-warning") : (costTelemetryCurrent ? "status-dot" : "status-dot status-dot-warning")} />{moduleStatus.projectName}{moduleStatus.environment ? ` · ${moduleStatus.environment}` : ""}</div>
          <p>{competitive ? (competitiveStatus.unresolved ? `${competitiveStatus.unresolved} current issues need attention` : `Latest check ${moduleStatus.freshness}`) : status.telemetryStatus === "degraded" ? `${status.unmappedAttempts} router attempt gap${status.unmappedAttempts === 1 ? "" : "s"}` : status.telemetryStatus === "no_data" ? "Database connected · no AI usage yet" : `Telemetry current · received ${moduleStatus.freshness}`}</p>
        </div>
      </aside>
      <div className="content-shell">
        <header className="topbar">
          <Link href="/" className="os-home-link">← PMM OS</Link>
          <div className="mobile-brand"><span className="brand-mark">{competitive ? "CI" : "AI"}</span><strong>{competitive ? "Competitive Intel" : "Cost Lab"}</strong></div>
          <div className="topbar-status"><span className={competitive ? (moduleStatus.connected ? "status-dot" : "status-dot status-dot-warning") : (costTelemetryCurrent ? "status-dot" : "status-dot status-dot-warning")} />{competitive ? (moduleStatus.connected ? "Evidence repository connected" : "Evidence repository unavailable") : !moduleStatus.connected ? "Cost database unavailable" : status.telemetryStatus === "degraded" ? "Cost telemetry gap detected" : status.telemetryStatus === "no_data" ? "Cost database connected · no usage" : "Cost telemetry current"}</div>
        </header>
        {competitive ? <CompetitiveIntelligenceTaskBar /> : null}
        <main className="main-content">
          {!competitive && costTopLevelPaths.has(pathname) ? <CostDateFilters /> : null}
          {children}
        </main>
      </div>
    </div>
  );
}
