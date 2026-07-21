"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const navigation = [
  { href: "/ai-cost-center", label: "Overview", mark: "⌂" },
  { href: "/usage", label: "Usage", mark: "↗" },
  { href: "/costs", label: "Costs", mark: "$" },
  { href: "/providers", label: "Providers & Rates", mark: "◫" },
  { href: "/tools", label: "Tools & Subscriptions", mark: "◇" },
  { href: "/issues", label: "Issues", mark: "!" },
  { href: "/settings", label: "Settings", mark: "⚙" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/") return <>{children}</>;
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link href="/ai-cost-center" className="brand" aria-label="AI Cost Lab overview">
          <span className="brand-mark">AI</span>
          <span><strong>Cost Lab</strong><small>Spend, explained.</small></span>
        </Link>
        <nav className="primary-nav" aria-label="Primary navigation">
          {navigation.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return <Link key={item.href} href={item.href} className={active ? "nav-link active" : "nav-link"}><span aria-hidden="true">{item.mark}</span>{item.label}</Link>;
          })}
        </nav>
        <div className="sidebar-foot">
          <div className="project-chip"><span className="status-dot" />PMM OS · Development</div>
          <p>Data received 3 min ago</p>
        </div>
      </aside>
      <div className="content-shell">
        <header className="topbar">
          <Link href="/" className="os-home-link">← PMM OS</Link>
          <div className="mobile-brand"><span className="brand-mark">AI</span><strong>Cost Lab</strong></div>
          <div className="topbar-status"><span className="status-dot" />All core systems operational</div>
          <div className="topbar-actions"><button className="icon-button" aria-label="Search">⌕</button><button className="avatar" aria-label="Admin account">DM</button></div>
        </header>
        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}
