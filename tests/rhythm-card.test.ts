import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RhythmCard, type RhythmCompany } from "../components/rail/timeline/rhythm-card";
import { companyCadence, type PublishingRow } from "../lib/competitive-intelligence/company-cadence";

const NOW = new Date("2026-11-23T12:00:00Z");
const weekly = (section: string, count: number, endDaysAgo: number): PublishingRow[] =>
  Array.from({ length: count }, (_, i) => ({
    section, item: `${section}-${i}`, checkedAt: "2026-11-22T05:00:00Z",
    date: new Date(NOW.getTime() - (endDaysAgo + (count - 1 - i) * 7) * 86_400_000).toISOString().slice(0, 10),
  }));
const company = (id: string, name: string, rows: PublishingRow[], isSelf = false): RhythmCompany => ({ id, name, isSelf, rhythm: companyCadence(rows, NOW) });
const render = (companies: RhythmCompany[]) => renderToStaticMarkup(createElement(RhythmCard, { companies }));

test("the card names each company's rhythm and says Quiet only for a watched, silent company", () => {
  const html = render([
    company("a", "Acme", weekly("https://acme.com/news", 10, 60), true),
    company("b", "Globex", weekly("https://globex.com/blog", 10, 2)),
    company("c", "Initech", weekly("https://initech.com/news", 2, 5)),
  ]);
  assert.match(html, /Acme \(your company\)/);
  assert.match(html, /Quiet/);
  assert.match(html, /nothing new for 59 days when last checked/);
  assert.match(html, /Steady/);
  assert.match(html, /about every 7 days; last item 2 days ago/);
  assert.match(html, /Too few dated items/);
  assert.doesNotMatch(html.slice(html.indexOf("Initech")), /Quiet/, "a company with two dated items is never called quiet");
});

test("no companies renders nothing; a company with no dates says so", () => {
  assert.equal(render([]), "");
  assert.match(render([company("d", "Hooli", [])]), /No dated items on record yet/);
});
