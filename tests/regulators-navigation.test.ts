import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadServerModule } from "./helpers/server-module";
import { SegmentedControl, Tabs } from "../components/rail/interactive";
import type { RegulatorSettingsData } from "../components/rail/regulator-controls";
import type { CiGovernanceUpdate } from "../lib/competitive-intelligence/types";

const link = ({ children, href }: { children: ReactNode; href: string }) => createElement("a", { href }, children);
const none = () => null;
const primitives = loadServerModule<typeof import("../components/rail/primitives")>("components/rail/primitives.tsx", {
  "./working-context-link": { WorkingContextLink: link },
});
const update: CiGovernanceUpdate = {
  evidenceId: "update-a", companyId: "eda", companyName: "EDA", title: "Consultation deadline",
  publishedAt: "2026-09-01", retrievedAt: "2026-09-02", originalUrl: "https://example.org/update",
  sourceLabel: "Official", isOfficialSource: true, reviewStatus: "under_review", impact: "high",
  insightId: "insight-a", summary: "The submission window closes soon.", effectiveDate: "2026-11-30",
  jurisdiction: "EU", applicability: null, complianceType: "mandatory", implications: [], categories: [],
};

function workspace(failSettings = false, failConnections = false) {
  const logs: string[] = [];
  const captured: RegulatorSettingsData[] = [];
  const reads: string[] = [];
  const repository = {
    listCompanyPortfolio: async () => {
      reads.push("portfolio");
      return [{
        id: "eda", name: "EDA", logoUrl: null, websiteUrl: "https://example.org",
        evidenceCount: 7, latestSuccessfulUpdateAt: "2026-10-01", scanState: "completed",
        updatedAt: "version-1",
      }];
    },
    listGovernanceUpdates: async () => { reads.push("updates"); return [update]; },
    listRegulatorSettings: async () => {
      reads.push("settings");
      if (failSettings) throw new Error("D1 unavailable");
      return new Map([["eda", {
        scanCadence: "weekly", shortCode: "EDA", jurisdiction: "EU",
        lastScheduledRunAt: "2026-10-01", lastScheduledRunSummary: "One update",
      }]]);
    },
    listRegulatorUpdateDates: async () => { reads.push("dates"); return new Map([["eda", ["2026-10-01"]]]); },
    listSources: async () => { reads.push("sources"); return [{ companyId: "eda", enabled: true, sourceType: "public_html" }]; },
    listArchived: async (entity: string) => { reads.push(`archived:${entity}`); return [{ id: "archive-a", title: "History retained" }]; },
  };
  const { RegulatorsTab } = loadServerModule<typeof import("../app/(rail)/dataset/regulators-tab")>(
    "app/(rail)/dataset/regulators-tab.tsx", {
      "../../../lib/competitive-intelligence/repository": { getCiRepository: () => repository },
      "../../../lib/competitive-intelligence/events-repository": { getEventRepository: () => ({}) },
      "../../../lib/competitive-intelligence/regulatory-connections": { loadRegulatoryConnections: async () => {
        if (failConnections) throw new Error("D1 unavailable");
        return { statementCount: 1, signals: [], events: [] };
      } },
      "../../../lib/monitoring": { logFailure: (_area: string, action: string) => logs.push(action) },
      "../../../components/rail/working-context-link": { WorkingContextLink: link },
      "../../../components/company-logo": { CompanyLogo: none },
      "../../../components/competitive-intelligence-ui": { formatCiDate: (date: string) => date },
      "../../../components/competitive-intelligence-actions": { CompanyProfileScanAction: none },
      "../../../components/rail/primitives": primitives,
      "../../../components/rail/archive-controls": {
        ArchiveSection: ({ title }: { title: string }) => createElement("p", null, title),
      },
      "../../../components/rail/regulator-controls": {
        AddRegulatorButton: () => createElement("button", null, "Add a regulator"),
        UploadUpdateButton: () => createElement("button", null, "Upload update"),
        ArchivedRegulatorsStrip: () => createElement("p", null, "Restore archived regulators"),
        RegulatorSettingsButton: ({ data }: { data: RegulatorSettingsData }) => {
          captured.push(data);
          return createElement("button", null, "Regulator settings");
        },
      },
      "../../../components/rail/regulators-chat": { RegulatorsChat: none },
      "../../../components/rail/update-review-controls": {
        UpdateReviewControls: () => createElement("button", null, "Review update"),
      },
    },
  );
  return { RegulatorsTab, logs, captured, reads };
}

test("Dataset regulator workspace retains selected update, management, schedule and archive history without writes", async () => {
  const { RegulatorsTab, logs, captured, reads } = workspace();
  const html = renderToStaticMarkup(await RegulatorsTab({ params: {
    tab: "regulators", scope: "unrelated-competitor", update: "update-a",
    status: "under_review", impact: "high", jurisdiction: "EU", compliance: "mandatory",
  } }));
  for (const text of ["All regulators", "Add a regulator", "Upload update", "Consultation deadline", "Review update",
    "Archived updates", "Archived regulators", "Regulator settings", "/competitive-intelligence/companies/eda",
    "/competitive-intelligence/evidence/update-a"]) assert.ok(html.includes(text), text);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].scanCadence, "weekly");
  assert.equal(captured[0].expectedUpdatedAt, "version-1");
  assert.equal(captured[0].updateCount, 7);
  assert.equal(JSON.stringify(captured[0].channels), JSON.stringify(["public html"]));
  assert.match(captured[0].scanStatus, /Last scheduled scan: 2026-10-01.*One update.*Next:/);
  assert.ok(html.includes("/dataset?tab=regulators"));
  assert.ok(!html.includes('href="/regulators'));
  assert.ok(!html.includes('aria-pressed='));
  assert.deepEqual(logs, []);
  assert.equal(reads.length, 7);
});

test("unavailable settings are explicit and cannot be saved as cadence-off defaults", async () => {
  const { RegulatorsTab, logs, captured } = workspace(true);
  const html = renderToStaticMarkup(await RegulatorsTab({ params: {} }));
  assert.match(html, /Regulator settings and scan cadence could not be loaded/);
  assert.match(html, /Scan cadence unavailable/);
  assert.equal(captured.length, 0);
  assert.deepEqual(logs, ["dataset.regulators.settings"]);
});

test("a missing update with no remaining filters does not offer a self-loop recovery", async () => {
  const { RegulatorsTab } = workspace();
  const html = renderToStaticMarkup(await RegulatorsTab({ params: { update: "missing", showArchived: "1" } }));
  assert.match(html, /The selected update is unavailable/);
  assert.ok(!html.includes("Show it without update filters"));
});

test("regulatory connection failure is logged and does not hide triage or source links", async () => {
  const { RegulatorsTab, logs } = workspace(false, true);
  const html = renderToStaticMarkup(await RegulatorsTab({ params: { update: "update-a", scope: "c1" } }));
  assert.match(html, /Connected regulatory knowledge could not be loaded/);
  assert.match(html, /Review update/);
  assert.match(html, /tab=statements&amp;evidence=update-a&amp;market=1&amp;scope=c1/);
  assert.deepEqual(logs, ["dataset.regulators.connections"]);
});

test("legacy route redirects instead of rendering a duplicate regulator workspace", async () => {
  const { GET } = loadServerModule<typeof import("../app/(rail)/regulators/route")>(
    "app/(rail)/regulators/route.ts",
  );
  const response = GET(new Request("https://test/regulators?update=update-a&update=update-b&jurisdiction=EU&scope=c1"));
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://test/dataset?tab=regulators&jurisdiction=EU&update=update-a&scope=c1");
});

test("rail keeps only three primary destinations and exposes secondary destinations through More", () => {
  let query = "tab=regulators&scope=c1";
  const { RailShell, railSectionFor } = loadServerModule<typeof import("../components/rail/rail-shell")>(
    "components/rail/rail-shell.tsx", {
      "next/link": link,
      "next/navigation": {
        usePathname: () => "/dataset",
        useSearchParams: () => new URLSearchParams(query),
        useRouter: () => ({ replace: none }),
      },
      "./activity-indicator": { ActivityIndicator: none },
      "./theme-toggle": { ThemeToggle: () => createElement("button", null, "Theme") },
    },
  );
  const props: ComponentProps<typeof RailShell> = { companies: [], children: "Final content" };
  const html = renderToStaticMarkup(createElement(RailShell, props));
  for (const text of ["Dataset", "Exploration", "Context", "More", "More navigation", "More destinations", "Dashboards", "Settings", "Theme", "Final content"]) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(!html.includes('href="/regulators'));
  assert.ok(!html.includes("Export market dossier"));
  assert.ok(!html.includes("/api/v1/competitive-intelligence/dossier"));
  assert.ok(!html.includes('aria-label="Company scope"'));
  assert.ok(html.includes('href="/dashboards?scope=c1"'));
  assert.ok(html.includes('href="/settings?scope=c1"'));
  assert.equal(railSectionFor("/regulators")?.href, "/dataset");
  assert.equal(railSectionFor("/dataset")?.href, "/dataset");
  query += "&market=0";
  const hidden = renderToStaticMarkup(createElement(RailShell, props));
  assert.match(hidden, /href="\/context\?scope=c1&amp;market=0"/);
  assert.equal(hidden.match(/href="\/dashboards\?scope=c1&amp;market=0"/g)?.length, 2, "desktop and More both retain hidden regulatory context");
  assert.equal(hidden.match(/href="\/settings\?scope=c1&amp;market=0"/g)?.length, 2);
});

test("preview selectors use native pressed buttons, while cadence uses a roving radio group", () => {
  const tabs = renderToStaticMarkup(createElement(Tabs, {
    label: "Preview", tabs: [{ id: "text", label: "Text" }, { id: "source", label: "Source" }],
    value: "text", onChange: none,
  }));
  assert.match(tabs, /role="group"/);
  assert.match(tabs, /aria-pressed="true"/);
  assert.ok(!tabs.includes('role="tab"'));
  const radio = SegmentedControl({
    label: "Cadence", options: [{ id: "off", label: "Off" }, { id: "daily", label: "Daily" }, { id: "weekly", label: "Weekly" }],
    value: "daily", onChange: (value) => changes.push(value),
  });
  const changes: string[] = [];
  type ButtonProps = ComponentProps<"button">;
  const buttons = radio.props.children as { props: ButtonProps }[];
  assert.deepEqual(buttons.map((button) => button.props.tabIndex), [-1, 0, -1]);
  assert.ok(buttons.every((button) => typeof button.props.onKeyDown === "function"));
  assert.deepEqual(changes, []);
});

test("dossier ownership follows its tab, not its URL prefix or return destination", () => {
  let pathname = "/competitive-intelligence/companies/c1";
  let query = "tab=dossier&returnTo=%2Fdataset%3Ftab%3Dcompanies";
  const { RailShell, railSectionFor } = loadServerModule<typeof import("../components/rail/rail-shell")>(
    "components/rail/rail-shell.tsx", {
      "next/link": ({ children, ...props }: { children: ReactNode; href: string }) => createElement("a", props, children),
      "next/navigation": {
        usePathname: () => pathname,
        useSearchParams: () => new URLSearchParams(query),
        useRouter: () => ({ replace: none }),
      },
      "./activity-indicator": { ActivityIndicator: none },
      "./theme-toggle": { ThemeToggle: none },
    },
  );
  const props: ComponentProps<typeof RailShell> = { companies: [], children: "Dossier content" };
  const render = () => renderToStaticMarkup(createElement(RailShell, props));
  for (const q of [query, "tab=dossier", "tab=dossier&version=2"]) {
    query = q;
    const html = render();
    assert.match(html, /href="\/context[^"]*" aria-current="page"/);
    assert.match(html, /text-lg font-medium text-ink">(?:<!--.*?-->)*Context/);
  }
  query = "tab=profile&returnTo=%2Fcontext";
  assert.match(render(), /href="\/dataset[^"]*" aria-current="page"/);
  assert.equal(railSectionFor(pathname, new URLSearchParams(query))?.href, "/dataset");
  pathname += "/briefing";
  assert.equal(railSectionFor(pathname)?.href, "/context");
});
