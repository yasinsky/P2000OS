"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { CiOperation } from "../../lib/competitive-intelligence/types";

// Replaces the sticky task bar: a quiet header pill that appears only while
// work is running or waiting on a review, linking to Dashboards → Operations.
export function ActivityIndicator() {
  const [operations, setOperations] = useState<CiOperation[]>([]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      let next: CiOperation[] = [];
      try {
        const response = await fetch("/api/v1/competitive-intelligence/operations?state=active", { cache: "no-store" });
        if (response.ok) next = ((await response.json()) as { operations?: CiOperation[] }).operations ?? [];
      } catch {
        // Status is best-effort; stay quiet and retry.
      }
      if (cancelled) return;
      setOperations(next);
      timer = setTimeout(poll, next.length ? 4_000 : 20_000);
    }
    function refresh() {
      if (timer) clearTimeout(timer);
      void poll();
    }
    void poll();
    window.addEventListener("ci-operations-refresh", refresh);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("ci-operations-refresh", refresh);
    };
  }, []);

  const review = operations.filter((operation) => operation.state === "awaiting_review").length;
  const running = operations.length - review;
  if (!operations.length) return null;
  const text = [running ? `${running} running` : "", review ? `${review} to review` : ""].filter(Boolean).join(" · ");
  return (
    <Link
      href="/dashboards?view=operations"
      role="status"
      className="inline-flex items-center gap-2 rounded-full bg-brand-tint px-3 py-1 text-xs font-medium text-brand-ink"
    >
      <span aria-hidden="true" className={`size-2 rounded-full bg-brand ${running ? "animate-pulse" : ""}`} />
      {text}
    </Link>
  );
}
