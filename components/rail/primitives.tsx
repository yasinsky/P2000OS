import type { ButtonHTMLAttributes, ReactNode } from "react";
import { companyColor } from "../../lib/scope";
import { WorkingContextLink } from "./working-context-link";

export type ButtonVariant = "filled" | "outlined" | "text";

const buttonBase = "inline-flex h-9 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:pointer-events-none";
const buttonVariants: Record<ButtonVariant, string> = {
  // Disabled is flat grey, not a faded blue: white text on pale blue is unreadable and still looks like a live call to action.
  filled: "bg-brand text-on-brand hover:bg-brand-hover disabled:bg-subtle disabled:text-ink-muted",
  outlined: "border border-line-strong text-ink hover:bg-subtle disabled:opacity-50",
  text: "text-brand-ink hover:bg-brand-tint disabled:opacity-50",
};

export function buttonClass(variant: ButtonVariant = "filled", className = "") {
  return `${buttonBase} ${buttonVariants[variant]} ${className}`.trim();
}

export function Button({ variant = "filled", className = "", type = "button", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button type={type} className={buttonClass(variant, className)} {...props} />;
}

export function ButtonLink({ href, variant = "outlined", children }: { href: string; variant?: ButtonVariant; children: ReactNode }) {
  return <WorkingContextLink href={href} className={buttonClass(variant)}>{children}</WorkingContextLink>;
}

export type PillTone = "neutral" | "info" | "success" | "warning" | "danger";

const pillTones: Record<PillTone, string> = {
  neutral: "bg-subtle text-ink-muted",
  info: "bg-brand-tint text-brand-ink",
  success: "bg-success-tint text-success",
  warning: "bg-warning-tint text-warning",
  danger: "bg-danger-tint text-danger",
};

export function Pill({ tone = "neutral", children }: { tone?: PillTone; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${pillTones[tone]}`}>{children}</span>;
}

export function PageHeader({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-medium text-ink">{title}</h1>
        <p className="mt-1 max-w-2xl text-sm text-ink-muted">{description}</p>
      </div>
      {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function BackLink({ href }: { href: string; children: ReactNode }) {
  return <WorkingContextLink href={href} back className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-ink hover:underline">← Back</WorkingContextLink>;
}

/** Header for a record opened from a rail view: way back, status pills, title and primary actions. */
export function DetailHeader({ back, badges, title, description, actions }: {
  back: { href: string; label: string };
  badges?: ReactNode;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6">
      <BackLink href={back.href}>{back.label}</BackLink>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          {badges ? <div className="mb-2 flex flex-wrap items-center gap-2">{badges}</div> : null}
          <h1 className="break-words text-xl font-medium text-ink">{title}</h1>
          {description ? <p className="mt-1 max-w-2xl text-sm text-ink-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}

export function Card({ title, actions, children, className = "" }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl bg-surface shadow-sm ring-1 ring-line ${className}`}>
      {title ? (
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3">
          {typeof title === "string" ? <h2 className="text-sm font-medium text-ink">{title}</h2> : <h2 className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-medium text-ink">{title}</h2>}
          {actions}
        </header>
      ) : null}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-surface p-4 shadow-sm ring-1 ring-line">
      <p className="text-xs text-ink-muted">{label}</p>
      <p className="mt-1 text-2xl font-medium text-ink">{value}</p>
      {hint ? <p className="mt-1 text-xs text-ink-muted">{hint}</p> : null}
    </div>
  );
}

export function EmptyState({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
      <h2 className="text-sm font-medium text-ink">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">{description}</p>
      {children ? <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div> : null}
    </div>
  );
}

export function CompanyChip({ id, name, self = false }: { id: string; name: string; self?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-ink">
      <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: companyColor(id) }} />
      {name}
      {self ? <span className="rounded bg-brand-tint px-1 text-[10px] font-medium text-brand-ink">You</span> : null}
    </span>
  );
}

/** Server-rendered tab strip: each tab is a link, so state lives in the URL. */
export function TabLinks({ label, tabs }: { label: string; tabs: { href: string; label: string; active: boolean }[] }) {
  return (
    <nav aria-label={label} className="flex max-w-full gap-4 overflow-x-auto border-b border-line">
      {tabs.map((tab) => (
        <WorkingContextLink
          key={tab.href}
          href={tab.href}
          aria-current={tab.active ? "page" : undefined}
          className={`shrink-0 border-b-2 px-1 pb-2 text-sm focus-visible:outline-2 focus-visible:outline-brand ${tab.active ? "border-brand font-medium text-ink" : "border-transparent text-ink-muted hover:text-ink"}`}
        >
          {tab.label}
        </WorkingContextLink>
      ))}
    </nav>
  );
}

/** Shown in place of a panel whose data failed to load; the rest of the page still renders. */
export function Unavailable({ what }: { what: string }) {
  return <p role="status" className="rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">{what} could not be loaded right now.</p>;
}
