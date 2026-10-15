import type { ReactNode } from "react";
import { Pill, type PillTone } from "./rail/primitives";

// Shared building blocks for the Market dossier record pages. They render with
// the rail design tokens, so every page in the app looks and themes the same.

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? <p className="mb-1 text-xs font-medium text-ink-muted">{eyebrow}</p> : null}
        <h1 className="text-xl font-medium text-ink">{title}</h1>
        <p className="mt-1 max-w-2xl text-sm text-ink-muted">{description}</p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

const badgeTones: Record<"positive" | "warning" | "danger" | "neutral" | "info" | "purple", PillTone> = {
  positive: "success", warning: "warning", danger: "danger", neutral: "neutral", info: "info", purple: "info",
};

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: keyof typeof badgeTones }) {
  return <Pill tone={badgeTones[tone]}>{children}</Pill>;
}

export function MetricCard({ label, value, delta, tone, explanation }: { label: string; value: string; delta?: ReactNode; tone?: "warning" | "danger"; explanation: string }) {
  const accent = tone === "danger" ? "border-t-2 border-t-danger" : tone === "warning" ? "border-t-2 border-t-warning" : "";
  return (
    <article className={`rounded-xl bg-surface p-4 shadow-sm ring-1 ring-line ${accent}`} title={explanation}>
      <p className="text-xs text-ink-muted">{label}</p>
      <p className="mt-1 text-2xl font-medium text-ink">{value}</p>
      {delta ? <div className="mt-1 text-xs text-ink-muted">{delta}</div> : null}
    </article>
  );
}

export function Section({ title, description, action, children, className = "" }: { title: string; description?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel min-w-0 rounded-xl bg-surface p-4 shadow-sm ring-1 ring-line ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-ink">{title}</h2>
          {description ? <p className="mt-0.5 text-xs text-ink-muted">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
