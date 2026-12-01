import assert from "node:assert/strict";
import test from "node:test";
import { customerFromAddress, customerFromTitle, industryOf, readStory, resultsOf, summarizeStories } from "../lib/competitive-intelligence/discovery/story-facts";

test("the customer comes from a short address, and a headline address falls back to the title", () => {
  assert.equal(customerFromAddress("https://vicosight.com/customers/acme-bank", "Vicosight"), "Acme Bank");
  assert.equal(customerFromAddress("https://vicosight.com/customers/case-study-initech", "Vicosight"), "Initech");
  assert.equal(customerFromAddress("https://vicosight.com/customers/how-acme-bank-cut-its-close-time-in-half", "Vicosight"), null, "a headline is not a name");
  assert.equal(customerFromAddress("https://vicosight.com/customers/vicosight", "Vicosight"), null, "never the vendor itself");
  assert.equal(customerFromAddress("https://vicosight.com/customers/12345", "Vicosight"), null);
});

test("titles name the customer in the usual shapes, and never the vendor or a generic word", () => {
  assert.equal(customerFromTitle("How Acme Bank cuts its close from 12 days to 5", "Vicosight"), "Acme Bank");
  assert.equal(customerFromTitle("Initech standardises reporting across 14 entities", "Vicosight"), "Initech");
  assert.equal(customerFromTitle("Case study: Globex Corporation | Vicosight", "Vicosight"), "Globex Corporation");
  assert.equal(customerFromTitle("Umbrella Health | Customer story", "Vicosight"), "Umbrella Health");
  assert.equal(customerFromTitle("Vicosight cuts costs for everyone", "Vicosight"), null);
  assert.equal(customerFromTitle("The future of reporting", "Vicosight"), null);
});

test("an industry needs the title to say it, or three separate mentions; otherwise it is not stated", () => {
  assert.equal(industryOf("How a regional bank closes faster", "").label, "Banking and financial services");
  const mentioned = industryOf("Faster close", "The insurer used underwriting data. As an insurance group it reinsures risk.");
  assert.equal(mentioned.label, "Insurance");
  assert.deepEqual(industryOf("Faster close", "We talked to a bank once.").label, null);
  assert.ok(industryOf("Hospital cuts costs", "").evidence.includes("hospital"));
});

test("results are the story's own sentences that state a figure, deduplicated and trimmed", () => {
  const text = "Acme was struggling. The close went from 12 days to 5. Cost fell by 32% in a year. Cost fell by 32% in a year. Nothing else changed. They saved $1.2 million across the group, and the team now reconciles in hours instead of weeks, which has changed how finance plans the quarter ahead of time.";
  const results = resultsOf(text);
  assert.equal(results.length, 3);
  assert.ok(results[0]!.includes("12 days to 5"));
  assert.ok(results.every((sentence) => sentence.length <= 160));
  assert.deepEqual(resultsOf("A story with no numbers at all. It is only words and quotes from happy people."), []);
});

test("a story is read as a whole, and a company's stories are summarised honestly", () => {
  const acme = readStory({ url: "https://vicosight.com/customers/acme-bank", title: "How Acme Bank cuts its close", text: "Acme is a bank. The close went from 12 days to 5.", companyName: "Vicosight" });
  assert.equal(acme.customer, "Acme Bank");
  assert.equal(acme.industry, "Banking and financial services");
  assert.equal(acme.results.length, 1);
  const bare = readStory({ url: "https://vicosight.com/customers/globex", title: "Globex", text: "Globex uses the product every day.", companyName: "Vicosight" });
  assert.equal(bare.industry, null);
  assert.deepEqual(bare.results, []);
  const summary = summarizeStories([{ facts: acme, publishedAt: "2026-05-01T00:00:00Z" }, { facts: bare, publishedAt: null }, { facts: acme, publishedAt: "2025-03-01T00:00:00Z" }]);
  assert.equal(summary.count, 3);
  assert.equal(summary.withResults, 2);
  assert.equal(summary.withIndustry, 2);
  assert.deepEqual(summary.industries, [{ label: "Banking and financial services", count: 2 }]);
  assert.deepEqual(summary.years, [{ year: 2026, count: 1 }, { year: 2025, count: 1 }]);
});
