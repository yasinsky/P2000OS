"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { CiOperation } from "../../lib/competitive-intelligence/types";

type ActiveOperation = Pick<CiOperation, "id" | "state">;

function isActiveOperation(value: unknown): value is ActiveOperation {
  return typeof value === "object" && value !== null &&
    "id" in value && typeof value.id === "string" && value.id.length > 0 &&
    "state" in value && typeof value.state === "string" &&
    ["queued", "running", "awaiting_review"].includes(value.state);
}

export function ActivityIndicator() {
  const [operations, setOperations] = useState<ActiveOperation[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Partner names awaiting a decision; null = unknown (never shown as zero).
  const [partnerNames, setPartnerNames] = useState<number | null>(null);
  const [otherDecisions, setOtherDecisions] = useState<{ regulationNames: number; capturedEmails: number }>({ regulationNames: 0, capturedEmails: 0 });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let requestId = 0;
    async function poll() {
      if (document.hidden) return;
      const current = ++requestId;
      let next: ActiveOperation[] | null = null;
      try {
        const response = await fetch("/api/v1/competitive-intelligence/pending-decisions", { cache: "no-store" });
        const body: unknown = response.ok ? await response.json() : null;
        const partners = typeof body === "object" && body !== null && "partners" in body && Array.isArray(body.partners) ? body.partners : null;
        if (!cancelled && current === requestId) setPartnerNames(partners ? partners.reduce((sum: number, row: unknown) => sum + (typeof row === "object" && row !== null && "count" in row && typeof row.count === "number" ? row.count : 0), 0) : null);
        const count = (key: string) => typeof body === "object" && body !== null && key in body && typeof (body as Record<string, unknown>)[key] === "number" ? (body as Record<string, number>)[key] : 0;
        if (!cancelled && current === requestId) setOtherDecisions({ regulationNames: count("regulationNames"), capturedEmails: count("capturedEmails") });
      } catch {
        if (!cancelled && current === requestId) { setPartnerNames(null); setOtherDecisions({ regulationNames: 0, capturedEmails: 0 }); }
      }
      try {
        const response = await fetch("/api/v1/competitive-intelligence/operations?state=active", { cache: "no-store" });
        if (!response.ok) throw new Error("Activity status could not be refreshed.");
        const body: unknown = await response.json();
        if (typeof body !== "object" || body === null || !("operations" in body) || !Array.isArray(body.operations) || !body.operations.every(isActiveOperation)) throw new Error("Activity status returned an invalid response.");
        next = body.operations;
        if (!cancelled && current === requestId) setError(null);
      } catch (caught) {
        if (!cancelled && current === requestId) setError(caught instanceof Error ? caught.message : "Activity status is unavailable.");
      }
      if (cancelled || current !== requestId) return;
      if (next) setOperations(next);
      // Quick checks only while work is moving; waiting for review doesn't move on its own.
      const moving = next === null || next.some((operation) => operation.state !== "awaiting_review");
      timer = setTimeout(poll, moving ? 4_000 : 30_000);
    }
    function refresh() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      // A tab nobody is looking at doesn't check; it catches up when shown again.
      if (!document.hidden) void poll();
    }
    refresh();
    window.addEventListener("ci-operations-refresh", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("ci-operations-refresh", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [retry]);

  const review = operations.filter((operation) => operation.state === "awaiting_review").length;
  const running = operations.length - review;
  const partnersWaiting = partnerNames ?? 0;
  const { regulationNames, capturedEmails } = otherDecisions;
  if (!operations.length && !error && !partnersWaiting && !regulationNames && !capturedEmails) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 text-xs">
      {running ? <Link prefetch={false} href="/dashboards?view=operations#active-operations" title="Current operations, up to 200; not individual proposals" className="rounded-full bg-brand-tint px-3 py-1 font-medium text-brand-ink">{running} running</Link> : null}
      {review ? <Link prefetch={false} href="/competitive-intelligence/issues?category=review" title="Operations with proposed items waiting for your decision, up to 200; not individual proposals" className="rounded-full bg-brand-tint px-3 py-1 font-medium text-brand-ink">{review} proposed {review === 1 ? "set" : "sets"}</Link> : null}
      {partnersWaiting ? <Link prefetch={false} href="/competitive-intelligence/issues?category=review" title="Partner names proposed from company statements, awaiting accept or reject" className="rounded-full bg-brand-tint px-3 py-1 font-medium text-brand-ink hover:underline">{partnersWaiting} partner name{partnersWaiting === 1 ? "" : "s"} proposed</Link> : null}
      {regulationNames ? <Link prefetch={false} href="/dataset?tab=regulators" title="Regulation names found in company statements, awaiting Track or Ignore" className="rounded-full bg-brand-tint px-3 py-1 font-medium text-brand-ink hover:underline">{regulationNames} regulation name{regulationNames === 1 ? "" : "s"} to review</Link> : null}
      {capturedEmails ? <Link prefetch={false} href="/dataset?tab=files#captured-emails" title="Captured emails not yet imported or dismissed" className="rounded-full bg-brand-tint px-3 py-1 font-medium text-brand-ink hover:underline">{capturedEmails} captured email{capturedEmails === 1 ? "" : "s"} to review</Link> : null}
      {error ? <span className="text-warning">{operations.length ? "Activity stale · last known state" : "Activity unavailable"} · {error} <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Retry activity</button> · <Link prefetch={false} href="/dashboards?view=operations" className="underline">Details</Link></span> : null}
    </div>
  );
}
