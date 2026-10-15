import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  STATEMENT_SENTIMENT_UPSERT_SQL, batchesOf, isSentiment, validateSentimentOutput,
} from "../lib/statement-sentiment";
import { classifyStatements } from "../lib/statement-sentiment-run";
import { deriveStatements, textHash } from "../lib/statements";

const statements = deriveStatements([{
  id: "ev1", companyId: "c", companyName: "Tangelo", title: "Update",
  content: "We launch a new pricing tier for growing teams this quarter. Security is included in every plan we sell to customers. Support response times slipped badly during the migration last month.",
}]);

test("statement keys follow the sentence text, not its position", () => {
  assert.equal(statements.length, 3);
  assert.equal(statements[0].key, `ev1#${textHash(statements[0].text)}`);
  assert.equal(textHash("  Hello   WORLD "), textHash("hello world"));
  assert.notEqual(textHash("hello world"), textHash("hello worlds"));
});

test("model output must label every supplied id exactly once", () => {
  const ids = ["a", "b"];
  assert.equal(validateSentimentOutput({ results: [{ id: "a", label: "positive", confidence: 0.9 }, { id: "b", label: "mixed", confidence: 0.5 }] }, ids)?.length, 2);
  assert.equal(validateSentimentOutput({ results: [{ id: "a", label: "positive", confidence: 0.9 }] }, ids), null);
  assert.equal(validateSentimentOutput({ results: [{ id: "a", label: "positive", confidence: 0.9 }, { id: "a", label: "negative", confidence: 0.9 }] }, ids), null);
  assert.equal(validateSentimentOutput({ results: [{ id: "a", label: "great", confidence: 0.9 }, { id: "b", label: "neutral", confidence: 0.9 }] }, ids), null);
  assert.equal(validateSentimentOutput({ results: [{ id: "a", label: "positive", confidence: 1.5 }, { id: "b", label: "neutral", confidence: 0.9 }] }, ids), null);
  assert.equal(validateSentimentOutput({ results: [{ id: "x", label: "positive", confidence: 0.9 }, { id: "b", label: "neutral", confidence: 0.9 }] }, ids), null);
  assert.equal(isSentiment("negative"), true);
  assert.equal(isSentiment("angry"), false);
});

test("statements are sent in batches of at most 40", () => {
  assert.deepEqual(batchesOf(Array.from({ length: 85 }, (_, i) => i), 40).map((batch) => batch.length), [40, 40, 5]);
});

test("a completed batch labels statements by key; an unusable batch is counted, not guessed", async () => {
  const good = { execute: async (task: { input: { statements: { id: string }[] } }) => ({
    status: "completed", taskId: "t1",
    output: { results: task.input.statements.map((s, i) => ({ id: s.id, label: i === 2 ? "negative" : "positive", confidence: 0.8 })) },
  }) };
  const run = await classifyStatements(statements, { router: good as never, id: () => "t1" });
  assert.equal(run.labelled.size, 3);
  assert.equal(run.labelled.get(statements[2].key)?.label, "negative");
  assert.equal(run.unresolved, 0);

  const bad = { execute: async () => ({ status: "completed", taskId: "t2", output: { results: [] } }) };
  const failed = await classifyStatements(statements, { router: bad as never });
  assert.equal(failed.labelled.size, 0);
  assert.equal(failed.unresolved, 3);
  assert.ok(failed.reason);

  const none = await classifyStatements([], { router: { execute: async () => { throw new Error("must not run"); } } as never });
  assert.equal(none.labelled.size, 0);
});

test("a person's label is never overwritten by a model, but always overwrites one", () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE ci_evidence (id TEXT PRIMARY KEY); INSERT INTO ci_evidence VALUES ('ev1');");
  sqlite.exec(readFileSync("drizzle/0024_statement_sentiment.sql", "utf8").replaceAll("--> statement-breakpoint", ""));
  const save = (label: string, source: "ai" | "user") => sqlite.prepare(STATEMENT_SENTIMENT_UPSERT_SQL).run("ev1#abc", "ev1", label, source, source === "ai" ? 0.7 : null, null, "now");
  const read = () => sqlite.prepare("SELECT label, source FROM ci_statement_sentiment WHERE statement_key = 'ev1#abc'").get() as { label: string; source: string };
  save("positive", "ai");
  save("negative", "ai");
  assert.deepEqual({ ...read() }, { label: "negative", source: "ai" });
  save("neutral", "user");
  assert.deepEqual({ ...read() }, { label: "neutral", source: "user" });
  save("positive", "ai");
  assert.deepEqual({ ...read() }, { label: "neutral", source: "user" });
  save("mixed", "user");
  assert.deepEqual({ ...read() }, { label: "mixed", source: "user" });
  assert.throws(() => save("furious", "ai"));
});
