import assert from "node:assert/strict";
import test from "node:test";
import { access, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { buildMatrix, contextHref, groupTimelineByMonth, heatLevel, monthLabel } from "../lib/context-view";
import { loadServerModule } from "./helpers/server-module";

const themes = [["pricing", "Pricing"], ["security", "Security"], ["hiring", "Hiring"]] as const;
const companies = [
  { id: "b", name: "Bolt", isSelf: false, evidenceCategoryCounts: { pricing: 4, security: 1 } },
  { id: "a", name: "Acme", isSelf: true, evidenceCategoryCounts: { pricing: 1 } },
  { id: "c", name: "Cirrus", isSelf: false, evidenceCategoryCounts: { pricing: 7 } },
];

test("matrix always keeps Self first, drops out-of-scope companies and empty themes", () => {
  const matrix = buildMatrix(companies, themes, (id) => id === "b");
  assert.deepEqual(matrix.columns.map((column) => column.name), ["Acme", "Bolt"]);
  assert.deepEqual(matrix.rows.map((row) => [row.slug, row.cells]), [["pricing", [1, 4]], ["security", [0, 1]]]);
});

test("matrix without a Self company just follows the scope", () => {
  const matrix = buildMatrix(companies.map((company) => ({ ...company, isSelf: false })), themes, (id) => id !== "a");
  assert.deepEqual(matrix.columns.map((column) => column.name), ["Bolt", "Cirrus"]);
});

test("heat levels bucket evidence counts", () => {
  assert.deepEqual([0, 1, 2, 3, 5, 6, 40].map(heatLevel), [0, 1, 1, 2, 2, 3, 3]);
});

test("timeline is newest first and grouped by month", () => {
  const item = (id: string, date: string) => ({ id, companyId: "a", companyName: "Acme", title: id, date, categories: [] });
  const groups = groupTimelineByMonth([item("old", "2026-07-02T00:00:00Z"), item("new", "2026-09-30T00:00:00Z"), item("mid", "2026-09-01T00:00:00Z")]);
  assert.deepEqual(groups.map((group) => [group.month, group.items.map((entry) => entry.id)]), [["2026-09", ["new", "mid"]], ["2026-07", ["old"]]]);
  assert.equal(monthLabel("2026-09"), "September 2026");
  assert.equal(monthLabel("garbage"), "garbage");
  assert.equal(contextHref({ scope: "a,b", persona: "p1" }), "/context?scope=a%2Cb&persona=p1");
  assert.equal(contextHref({}), "/context");
});

test("aggregate market export has no route, dialog, serializer or application entry points", async () => {
  for (const path of [
    "app/api/v1/competitive-intelligence/dossier/route.ts",
    "components/rail/dossier-dialog.tsx",
    "lib/competitive-intelligence/dossier.ts",
  ]) {
    await assert.rejects(access(path), { code: "ENOENT" });
  }
  async function check(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await check(path);
      else if (/\.(tsx?|mjs)$/.test(entry.name)) {
        const text = await readFile(path, "utf8");
        assert.doesNotMatch(text, /Export market dossier|Export dossier|dossier-dialog|buildDossierMarkdown|parseDossierSections/, path);
        assert.doesNotMatch(text, /\/api\/v1\/competitive-intelligence\/dossier(?:[?"'`]|$)/, path);
      }
    }
  }
  await Promise.all(["app", "components", "lib"].map(check));
});

test("individual stakeholder briefings still download their stored Markdown", async () => {
  const markdown = "# Stakeholder briefing\n\nStored cited content [evidence-a].\n";
  const { GET } = loadServerModule<typeof import("../app/api/v1/competitive-intelligence/briefs/[briefId]/download/route")>(
    "app/api/v1/competitive-intelligence/briefs/[briefId]/download/route.ts", {
      "@/lib/competitive-intelligence/repository": {
        getCiRepository: () => ({
          getBrief: async (id: string) => {
            assert.equal(id, "brief-a");
            return { companyName: "Acme", version: 3, contentMarkdown: markdown };
          },
        }),
      },
      "@/lib/competitive-intelligence/http": { ciErrorResponse: (error: unknown) => { throw error; } },
      "@/lib/competitive-intelligence/types": await import("../lib/competitive-intelligence/types"),
    },
  );
  const response = await GET(new Request("https://test/download"), { params: Promise.resolve({ briefId: "brief-a" }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="acme-competitive-brief-v3.md"');
  assert.equal(await response.text(), markdown);
});
