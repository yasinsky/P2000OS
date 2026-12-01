import assert from "node:assert/strict";
import test from "node:test";
import { historyCutoff, outsideHistory, statedDays, windowIsHistorical } from "../lib/competitive-intelligence/history-cutoff";
import { evidenceWindows, listingDocument, selectWindows } from "../lib/competitive-intelligence/evidence-windows";

const now = new Date("2026-11-30T12:00:00.000Z");

test("the history window is three years back from today", () => {
  assert.equal(historyCutoff(now), "2023-11-30");
});

test("a signal is outside the window only when it states dates and every one is older than the cutoff", () => {
  assert.equal(outsideHistory({ statement: "CtrlPrint 2022.04 (published 5 April, 2022) added mentions.", timePhrases: ["2022-04-05"], now }), true);
  assert.equal(outsideHistory({ statement: "Acme launched X on 2026-03-02.", timePhrases: ["2026-03-02"], now }), false);
  assert.equal(outsideHistory({ statement: "Acme changed in 2022-01-01 and again on 2026-02-01.", timePhrases: [], now }), false, "one recent date keeps it");
  assert.equal(outsideHistory({ statement: "Acme is a platform for annual reports.", timePhrases: [], now }), false, "no date: it may be a standing fact");
  assert.equal(outsideHistory({ statement: "Acme set a goal.", timePhrases: ["in 2022"], now }), true, "a year counts by its last day");
  assert.equal(outsideHistory({ statement: "Acme set a goal.", timePhrases: ["in 2024"], now }), false);
  assert.deepEqual(statedDays("On 2024-05-29 Xplir reported", ["2024-05-30"]), ["2024-05-29", "2024-05-30"]);
});

test("a later window of release notes that only mentions older years is history; the first window is always read", () => {
  const old = "Release 2022.04 on 2022-04-05\nRelease 2022.03 on 2022-03-01\nRelease 2021.12 on 2021-12-10";
  assert.equal(windowIsHistorical(old, 1, now), true);
  assert.equal(windowIsHistorical(old, 0, now), false);
  assert.equal(windowIsHistorical("Release 2024.01 on 2024-01-05\nRelease 2023.12 on 2023-12-01\nRelease 2022.12", 1, now), false, "a recent year keeps the window");
  assert.equal(windowIsHistorical("Founded in 1998. Offices in 2001.", 1, now), false, "fewer than three year mentions");
});

test("old windows are not selected and do not keep their page waiting", () => {
  const recent = Array.from({ length: 120 }, (_, i) => `Release ${i} of 2026 on 2026-0${(i % 9) + 1}-01`);
  const older = Array.from({ length: 120 }, (_, i) => `Release ${i} of 2021 on 2021-0${(i % 9) + 1}-01`);
  const doc = { id: "rn", canonicalUrl: "https://acme.com/release-notes", title: "Release notes", normalizedContent: [...recent, ...older].join("\n") };
  assert.equal(evidenceWindows(doc).length, 2);
  const withCutoff = selectWindows([doc], null, now);
  assert.deepEqual(withCutoff.selected.map((window) => window.index), [0]);
  assert.equal(withCutoff.pendingAfter, 0);
  assert.deepEqual(withCutoff.completedEvidenceIds, ["rn"]);
  assert.equal(selectWindows([doc], null).selected.length, 2, "without a date every window is read");
});

test("a listing leaves out items dated before the cutoff and keeps undated ones", () => {
  const doc = { id: "news", canonicalUrl: "https://acme.com/news", title: "News", normalizedContent: "x" };
  const result = listingDocument(doc, {
    mode: "titles", now,
    items: [
      { title: "New thing", dateIso: "2026-09-01" }, { title: "Last year", dateIso: "2025-02" },
      { title: "Old thing", dateIso: "2021-05-04" }, { title: "Old month", dateIso: "2022-06" }, { title: "No date", dateIso: null },
    ],
  });
  assert.deepEqual(result?.normalizedContent.split("\n"), ["New thing", "Last year", "No date"]);
});
