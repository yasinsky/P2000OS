import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ColumnChart } from "../components/rail/charts";
import { formatUsd } from "../lib/dashboard-format";
import { loadServerModule } from "./helpers/server-module";
import { workingContextHref } from "../lib/working-context";
import type { DatasetFileRow } from "../lib/dataset-files";

const longName = `${"VeryLongUnbrokenFilename".repeat(12)}.pdf`;
const rows: DatasetFileRow[] = [{
  id: "fixture-file", name: longName, type: "pdf", companyId: "fixture-company",
  companyName: "Fixture company", status: "Has proposals", needsAttention: true,
  labels: ["Pricing", "Security", "LongLabel".repeat(5)], date: "2026-10-26",
}];
const primitives = loadServerModule<typeof import("../components/rail/primitives")>(
  "components/rail/primitives.tsx", {
    "./working-context-link": { WorkingContextLink: ({ children, href }: { children: ReactNode; href: string }) => createElement("a", { href }, children) },
  },
);
const files = loadServerModule<typeof import("../components/rail/files-workbench")>(
  "components/rail/files-workbench.tsx", {
    "next/navigation": { useRouter: () => ({ refresh() {} }), usePathname: () => "/dataset", useSearchParams: () => new URLSearchParams("tab=files&scope=fixture-company") },
    "./working-context-link": { WorkingContextLink: ({ children, href, currentHref }: { children: ReactNode; href: string; currentHref?: string }) => createElement("a", { href: workingContextHref(href, currentHref ?? "/dataset") }, children) },
    "./primitives": primitives,
  },
);

test("Files exposes named native preview buttons, local scroll region and shrinkable grid cards", () => {
  const html = renderToStaticMarkup(createElement(files.FilesWorkbench, {
    rows, companies: [{ id: "fixture-company", name: "Fixture company" }], attentionOnly: false,
  }));
  assert.match(html, new RegExp(`aria-label="Preview ${longName.replace(/\./g, "\\.")}"`));
  assert.match(html, /aria-controls="[^"]+"/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /Dataset files, scroll horizontally for all columns/);
  assert.match(html, /tabindex="0" class="relative max-w-full overflow-x-auto/);
  assert.match(html, /grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-5/);
  assert.match(html, /min-w-0 lg:col-span-3/);
  assert.match(html, /min-w-0 lg:col-span-2/);
  assert.match(html, /Select a file to preview it/);
  assert.match(html, /scope="col" class="w-20"/);
  assert.match(html, /min-w-0 max-w-full rounded border border-dashed/);
});

test("the file-list focus destination remains available when filters hide every row", () => {
  const html = renderToStaticMarkup(createElement(files.FilesWorkbench, {
    rows: rows.map((row) => ({ ...row, needsAttention: false })), companies: [], attentionOnly: true,
  }));
  assert.match(html, /tabindex="-1" role="region" aria-label="File list"/);
  assert.match(html, /No files match these filters/);
  assert.doesNotMatch(html, /aria-label="Preview VeryLong/);
});

test("daily chart provides every full date and identically formatted amount without hover", () => {
  const points = [
    { label: "31 Dec", date: "2025-12-31", value: 0 },
    { label: "1 Jan", date: "2026-01-01", value: 0.0004 },
    { label: "2 Jan", date: "2026-01-02", value: 1.237 },
  ];
  const html = renderToStaticMarkup(createElement(ColumnChart, { points, format: formatUsd, label: "Estimated spend per day (USD, UTC)" }));
  assert.match(html, /<figure aria-label="Estimated spend per day \(USD, UTC\)"/);
  assert.match(html, /<details/);
  assert.match(html, /<summary[^>]*>View all values as a table<\/summary>/);
  assert.match(html, /<caption[^>]*>Estimated spend per day \(USD, UTC\) · all dates and values<\/caption>/);
  assert.match(html, /scope="col"[^>]*>Date/);
  assert.match(html, /scope="col"[^>]*>Amount/);
  assert.equal((html.match(/scope="row"/g) ?? []).length, points.length);
  for (const point of points) {
    assert.ok(html.includes(`<time dateTime="${point.date}">${point.date}</time>`));
    assert.ok(html.includes(`>${formatUsd(point.value)}</td>`));
    assert.ok(html.includes(`title="${point.date}: ${formatUsd(point.value)}"`));
  }
  assert.match(html, /role="region" aria-label="Estimated spend per day \(USD, UTC\) data" tabindex="0"/);
});

test("daily table retains all dates for a long period, including zero-spend days", () => {
  const points = Array.from({ length: 90 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10);
    return { label: date, date, value: index % 2 ? 1 : 0 };
  });
  const html = renderToStaticMarkup(createElement(ColumnChart, { points, format: formatUsd, label: "Daily spend" }));
  assert.equal((html.match(/scope="row"/g) ?? []).length, 90);
  assert.equal((html.match(/>\$0.00<\/td>/g) ?? []).length, 45);
});

test("empty chart data remains an explicit empty state, never manufactured values", () => {
  const html = renderToStaticMarkup(createElement(ColumnChart, { points: [], format: formatUsd, label: "Daily spend" }));
  assert.match(html, /No values in this period/);
  assert.equal((html.match(/scope="row"/g) ?? []).length, 0);
});

test("spend overview supplies full UTC dates and zero days without changing stored amounts", async () => {
  const bounds: unknown[][] = [];
  const overview = loadServerModule<typeof import("../lib/cost-lab-data")>("lib/cost-lab-data.ts", {
    "cloudflare:workers": { env: { DB: {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) { bounds.push(values); return this; },
          first: async () => ({ totalEvents: 1, estimatedMicros: 400 }),
          all: async () => ({ results: sql.includes("AS day,") ? [{ day: "2026-01-01", valueMicros: 400 }] : [] }),
        };
      },
    } } },
    "../db": {},
    "./monitoring": { measureDbQuery: (_name: string, run: () => unknown) => run() },
  });
  const result = await overview.getCostLabCostOverview({
    start: new Date("2025-12-31T00:00:00Z"), endExclusive: new Date("2026-01-03T00:00:00Z"),
    startInput: "2025-12-31", endInput: "2026-01-02", label: "Cross-year fixture",
  });
  assert.deepEqual(Array.from(result.dailySpend, ({ date, value }) => ({ date, value })), [
    { date: "2025-12-31", value: 0 }, { date: "2026-01-01", value: 0.0004 }, { date: "2026-01-02", value: 0 },
  ]);
  assert.equal(result.summary.estimated, 0.0004);
  assert.ok(bounds.every(([start, end]) => start === "2025-12-31T00:00:00.000Z" && end === "2026-01-03T00:00:00.000Z"));
});

test("column chart scrolls sideways, is keyboard reachable, and prints every value as visible text", () => {
  const points = Array.from({ length: 60 }, (_, index) => ({ label: `D${index}`, date: `2026-01-${String((index % 28) + 1).padStart(2, "0")}-${index}`, value: index / 10 }));
  const html = renderToStaticMarkup(createElement(ColumnChart, { points, format: formatUsd, label: "Daily spend" }));
  assert.match(html, /role="region"[^>]*tabindex="0"[^>]*class="overflow-x-auto/);
  assert.match(html, /min-width:2880px/);
  for (const point of points) assert.ok(html.includes(`>${formatUsd(point.value)}</span>`), `label for ${point.label}`);
});


test("returning Files view restores type, selected preview and its evidence return URL", () => {
  const html = renderToStaticMarkup(createElement(files.FilesWorkbench, {
    rows: [...rows, { ...rows[0], id: "other", name: "Other web page", type: "web" }],
    companies: [], attentionOnly: false, initialType: "pdf", initialFile: "fixture-file", initialPreview: "Metadata",
  }));
  assert.match(html, /id="file-fixture-file"/);
  assert.doesNotMatch(html, /Preview Other web page/);
  assert.match(html, /value="pdf" selected=""/);
  assert.match(html, /aria-pressed="true"[^>]*>Metadata/);
  const href = html.match(/href="([^"]+)"[^>]*>Open evidence and processing details/)?.[1].replaceAll("&amp;", "&");
  assert.ok(href);
  const origin = new URL(href, "https://test").searchParams.get("returnTo");
  assert.ok(origin);
  const restored = new URL(origin, "https://test");
  assert.equal(restored.searchParams.get("fileType"), "pdf");
  assert.equal(restored.searchParams.get("file"), "fixture-file");
  assert.equal(restored.searchParams.get("preview"), "Metadata");
  assert.equal(restored.searchParams.get("scope"), "fixture-company");
  assert.equal(restored.hash, "#file-fixture-file");
});
