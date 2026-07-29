"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CiOperation } from "../lib/competitive-intelligence/types";

type OperationsResponse = {
  operations?: CiOperation[];
  executionModel?: string;
};

function elapsed(value: string | null, now: number) {
  if (!value) return "not started";
  const seconds = Math.max(0, Math.floor((now - new Date(value).getTime()) / 1_000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function label(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function CompetitiveIntelligenceTaskBar() {
  const [operations, setOperations] = useState<CiOperation[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [announcement, setAnnouncement] = useState("");
  const previous = useRef(new Map<string, CiOperation>());

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const response = await fetch(
          "/api/v1/competitive-intelligence/operations?state=active",
          { cache: "no-store" },
        );
        if (!response.ok) throw new Error("Operation status unavailable");
        const result = await response.json() as OperationsResponse;
        const next = result.operations ?? [];
        if (cancelled) return;
        const nextIds = new Set(next.map((operation) => operation.id));
        const finished = [...previous.current.values()].filter(
          (operation) => !nextIds.has(operation.id),
        );
        if (finished.length) {
          setAnnouncement(
            `${finished.length === 1 ? "Task" : `${finished.length} tasks`} left the active queue. Refresh the linked result for the final outcome.`,
          );
        }
        previous.current = new Map(next.map((operation) => [operation.id, operation]));
        setOperations(next);
        timer = setTimeout(poll, next.length ? 4_000 : 20_000);
      } catch {
        if (!cancelled) timer = setTimeout(poll, 20_000);
      }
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

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  const groups = useMemo(() => (
    ["running", "queued", "awaiting_review"] as const
  ).map((state) => ({
    state,
    operations: operations.filter((operation) => operation.state === state),
  })).filter((group) => group.operations.length), [operations]);
  const lead = operations[0];

  return (
    <section className={`ci-task-bar${expanded ? " expanded" : ""}`} aria-label="Competitive Intelligence tasks">
      <div className="ci-task-summary">
        <span className={operations.length ? "ci-task-spinner" : "ci-task-dot"} aria-hidden="true" />
        <div>
          <strong>
            {operations.length
              ? `${operations.length} ${operations.length === 1 ? "task" : "tasks"} active`
              : "No active tasks"}
          </strong>
          <span>
            {lead
              ? `${lead.companyName ?? "Competitive Intelligence"} · ${label(lead.stage)} · ${elapsed(lead.startedAt ?? lead.createdAt, now)}`
              : "Durable status will remain visible across Competitive Intelligence screens."}
          </span>
        </div>
        {operations.length ? (
          <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
            {expanded ? "Collapse" : "Expand"}
          </button>
        ) : null}
      </div>
      {expanded ? (
        <div className="ci-task-groups">
          {groups.map((group) => (
            <div key={group.state}>
              <h2>{label(group.state)}</h2>
              {group.operations.map((operation) => {
                const percent = operation.totalUnits
                  ? Math.min(100, Math.round(operation.completedUnits / operation.totalUnits * 100))
                  : null;
                const content = (
                  <>
                    <div>
                      <strong>{operation.companyName ?? label(operation.operationType)}</strong>
                      <span>{operation.message}</span>
                    </div>
                    <div className="ci-task-progress">
                      <span style={{ width: percent == null ? "18%" : `${percent}%` }} />
                    </div>
                    <small>
                      {operation.totalUnits
                        ? `${operation.completedUnits}/${operation.totalUnits}`
                        : label(operation.stage)}
                      {" · "}{elapsed(operation.startedAt ?? operation.createdAt, now)}
                    </small>
                  </>
                );
                return operation.resultRoute
                  ? <Link href={operation.resultRoute} key={operation.id} className="ci-task-row">{content}</Link>
                  : <div key={operation.id} className="ci-task-row">{content}</div>;
              })}
            </div>
          ))}
          <p className="ci-task-truth">This deployment records durable progress, while execution remains owned by the initiating request.</p>
        </div>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    </section>
  );
}
