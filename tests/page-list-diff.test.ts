import assert from "node:assert/strict";
import test from "node:test";
import { diffPageLists, normalizeListedPages } from "../lib/competitive-intelligence/page-list-diff";

const listingUrl = "https://www.example.com/solutions";
const page = (path: string, title = path) => ({ url: `https://www.example.com${path}`, title });

test("a new page under the section is reported as added, others are kept", () => {
  const diff = diffPageLists({
    previous: [page("/solutions/banking"), page("/solutions/insurance")],
    next: [page("/solutions/banking"), page("/solutions/insurance"), page("/solutions/esg", "ESG")],
    basis: "items", listingUrl,
  });
  assert.deepEqual(diff.added.map((p) => p.url), ["https://example.com/solutions/esg"]);
  assert.equal(diff.removed.length, 0);
  assert.equal(diff.kept, 2);
  assert.equal(diff.summary, "1 new page.");
});

test("no change reads as no new pages, never as an error", () => {
  const same = [page("/solutions/banking"), page("/solutions/insurance")];
  const diff = diffPageLists({ previous: same, next: [...same].reverse(), basis: "links", listingUrl });
  assert.equal(diff.added.length + diff.removed.length, 0);
  assert.equal(diff.summary, "No pages added or removed (2 listed).");
});

test("removed pages are reported, and URL noise does not create fake pages", () => {
  const diff = diffPageLists({
    previous: [page("/solutions/banking"), page("/solutions/old")],
    next: [{ url: "https://example.com/solutions/banking/?utm_source=x#top", title: "Banking" }],
    basis: "items", listingUrl,
  });
  assert.deepEqual(diff.removed.map((p) => p.url), ["https://example.com/solutions/old"]);
  assert.equal(diff.added.length, 0);
});

test("links outside the section, other hosts and the listing itself are ignored", () => {
  const pages = normalizeListedPages([
    page("/solutions"), page("/pricing"), { url: "https://other.test/solutions/x", title: "x" }, page("/solutions/real"), { url: "mailto:a@b.c", title: "m" },
  ], listingUrl);
  assert.deepEqual([...pages.keys()], ["https://example.com/solutions/real"]);
});

test("added pages we already hold are counted separately", () => {
  const diff = diffPageLists({
    previous: [page("/solutions/a")], next: [page("/solutions/a"), page("/solutions/b"), page("/solutions/c")],
    basis: "items", listingUrl, storedUrls: ["https://www.example.com/solutions/b"],
  });
  assert.equal(diff.addedAlreadyStored, 1);
  assert.equal(diff.summary, "2 new pages (1 not stored yet).");
});

test("summary wording: all stored, nothing listed", () => {
  const stored = diffPageLists({ previous: [page("/solutions/a")], next: [page("/solutions/a"), page("/solutions/b")], basis: "items", listingUrl, storedUrls: ["https://www.example.com/solutions/b"] });
  assert.equal(stored.summary, "1 new page (already stored).");
  const empty = diffPageLists({ previous: [], next: [], basis: "links", listingUrl });
  assert.equal(empty.summary, "", "nothing listed on either capture: say nothing");
});
