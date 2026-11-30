import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadServerModule } from "./helpers/server-module";

function stub(name: string) {
  const Stub = () => createElement("span", null, name);
  Stub.displayName = name;
  return Stub;
}
const table = loadServerModule<typeof import("../components/rail/source-register-table")>(
  "components/rail/source-register-table.tsx", {
    "./working-context-link": { WorkingContextLink: ({ children, href }: { children: ReactNode; href: string }) => createElement("a", { href }, children) },
    "./grade-badge": { GradeBadge: stub("grade"), GradeKey: stub("grade-key") },
    "./expandable-row": { ExpandableRow: ({ cells, detail }: { cells: ReactNode; detail: ReactNode }) => createElement("tr", null, cells, createElement("td", null, detail)) },
    "./primitives": { Pill: ({ children }: { children: ReactNode }) => createElement("span", null, children) },
    "./source-register-editor": { SourceRegisterEditor: stub("editor") },
    "./source-candidate-actions": { SourceCandidateActions: stub("candidate-actions") },
    "../competitive-intelligence-ui": { formatCiDate: (value: string) => value.slice(0, 10) },
  },
);

const row = (id: string) => ({
  kind: "source", id, label: "Events", url: "https://acme.com/events", companyId: "acme", companyName: "Acme",
  ownership: "own_domain", sourceClass: "event_website", grade: { code: "B1", origin: "default", defaultGrade: { reliability: "B", claimType: "1" } },
  gradeExplanation: "", monitoringState: "monitor", accessMode: "collectable", companyStatus: "active",
  latestStatus: "captured", lastSuccessAt: "2026-11-30T10:00:00.000Z", lastCheckedAt: null, evidenceCount: 3, note: null,
}) as never;

test("the Sources tab shows which pages appeared since the previous capture, per source", () => {
  const changes = new Map([["s1", "1 new page. Compared with 2026-11-23."]]);
  const html = renderToStaticMarkup(createElement(table.SourceRegisterTable, { rows: [row("s1"), row("s2")], changes }));
  assert.equal((html.match(/1 new page\. Compared with 2026-11-23\./g) ?? []).length, 1, "only the source with a comparison shows it");
});

test("without a comparison nothing extra is shown", () => {
  const html = renderToStaticMarkup(createElement(table.SourceRegisterTable, { rows: [row("s1")] }));
  assert.doesNotMatch(html, /Compared with/);
});
