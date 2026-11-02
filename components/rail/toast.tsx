"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/**
 * App-wide status message. It sits in a reserved strip at the bottom of the screen (the page
 * keeps matching bottom padding, so it never covers content), stays long enough to read,
 * pauses while hovered or focused, and can carry one follow-up action ("Go to next item").
 */

export type ToastAction = { label: string; href?: string; onClick?: () => void };
export type ToastInput = { message: string; tone?: "success" | "error" | "info"; action?: ToastAction; durationMs?: number };
type ToastState = ToastInput & { id: number; tone: "success" | "error" | "info" };

export const TOAST_SUCCESS_MS = 9000;
export const TOAST_ERROR_MS = 14000;
/** Bottom padding the page keeps free for the message; see RailShell. */
export const TOAST_SAFE_AREA = "6rem";

const ToastContext = createContext<{ show: (toast: ToastInput) => void; dismiss: () => void } | null>(null);

/** Null outside the rail shell; callers then fall back to their inline message. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const [paused, setPaused] = useState(false);
  const counter = useRef(0);
  const dismiss = useCallback(() => setToast(null), []);
  const show = useCallback((input: ToastInput) => {
    counter.current += 1;
    setToast({ ...input, tone: input.tone ?? "success", id: counter.current });
  }, []);

  useEffect(() => {
    if (!toast || paused) return;
    const timer = window.setTimeout(() => setToast(null), toast.durationMs ?? (toast.tone === "error" ? TOAST_ERROR_MS : TOAST_SUCCESS_MS));
    return () => window.clearTimeout(timer);
  }, [toast, paused]);

  const value = useMemo(() => ({ show, dismiss }), [show, dismiss]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-4 md:bottom-6 md:pl-24">
        {toast ? (
          <div
            key={toast.id}
            role={toast.tone === "error" ? "alert" : "status"}
            data-toast={toast.tone}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
            className="rail-toast pointer-events-auto relative flex w-full max-w-xl items-center gap-3 overflow-hidden rounded-xl border border-line-strong bg-surface py-3 pl-4 pr-2 text-sm text-ink shadow-lg"
          >
            <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${toast.tone === "error" ? "bg-danger" : toast.tone === "info" ? "bg-brand" : "bg-success"}`} />
            <p className="min-w-0 flex-1 leading-snug">{toast.message}</p>
            {toast.action ? <ToastActionControl action={toast.action} onDone={dismiss} /> : null}
            <button type="button" aria-label="Dismiss message" onClick={dismiss} className="shrink-0 rounded-full px-2.5 py-1 text-lg leading-none text-ink-muted hover:bg-subtle hover:text-ink">×</button>
          </div>
        ) : null}
      </div>
    </ToastContext.Provider>
  );
}

function ToastActionControl({ action, onDone }: { action: ToastAction; onDone: () => void }) {
  const className = "shrink-0 rounded-full bg-brand px-3.5 py-1.5 text-sm font-medium text-on-brand hover:bg-brand-hover";
  if (action.href && !action.onClick) return <Link prefetch={false} href={action.href} onClick={onDone} className={className}>{action.label}</Link>;
  return <button type="button" className={className} onClick={() => { action.onClick?.(); onDone(); }}>{action.label}</button>;
}
