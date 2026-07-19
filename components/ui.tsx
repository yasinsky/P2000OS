import type { ReactNode } from "react";

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description: string; actions?: ReactNode }) {
  return <div className="page-header"><div>{eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}<h1>{title}</h1><p>{description}</p></div>{actions ? <div className="page-actions">{actions}</div> : null}</div>;
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "positive" | "warning" | "danger" | "neutral" | "info" | "purple" }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function MetricCard({ label, value, delta, tone, explanation }: { label: string; value: string; delta?: ReactNode; tone?: "warning" | "danger"; explanation: string }) {
  return <article className={`metric-card${tone ? ` metric-${tone}` : ""}`}><div className="metric-label"><span>{label}</span><details className="info-tip"><summary aria-label={`Explain ${label}`}>i</summary><div>{explanation}</div></details></div><strong>{value}</strong>{delta ? <div className="metric-delta">{delta}</div> : null}</article>;
}

export function Section({ title, description, action, children, className = "" }: { title: string; description?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}><div className="panel-header"><div><h2>{title}</h2>{description ? <p>{description}</p> : null}</div>{action}</div>{children}</section>;
}

export function Money({ value, currency = "USD" }: { value: number | null; currency?: "USD" | "SEK" }) {
  if (value == null) return <span className="muted">Unresolved</span>;
  return <>{new Intl.NumberFormat(currency === "SEK" ? "sv-SE" : "en-US", { style: "currency", currency, minimumFractionDigits: value < 1 ? 3 : 2, maximumFractionDigits: value < 1 ? 4 : 2 }).format(value)}</>;
}

export function FreshnessItem({ label, value, stale = false }: { label: string; value: string; stale?: boolean }) {
  return <div className="freshness-item"><span className={stale ? "fresh-dot stale" : "fresh-dot"} /><div><p>{label}</p><strong>{value}</strong></div></div>;
}
