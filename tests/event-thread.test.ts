import assert from "node:assert/strict";
import test from "node:test";
import { eventThread } from "../components/rail/timeline/event-thread";
import type { CiEvent } from "../lib/competitive-intelligence/events";

const event = (id: string, relatedEventId: string | null, eventDate = "2026-01-01") =>
  ({ id, relatedEventId, eventDate }) as unknown as CiEvent;

test("an update whose predecessor is not loaded is still a linked thread, with no earlier event resolved", () => {
  const update = event("b", "a");
  const thread = eventThread(update, new Map([["b", update]]));
  assert.equal(thread.linked, true);
  assert.equal(thread.earlier, null);
});

test("an earlier event that is loaded resolves, and later updates are listed oldest first", () => {
  const first = event("a", null, "2026-01-01");
  const second = event("b", "a", "2026-03-01");
  const third = event("c", "a", "2026-02-01");
  const thread = eventThread(first, new Map([first, second, third].map((item) => [item.id, item])));
  assert.deepEqual(thread.later.map((item) => item.id), ["c", "b"]);
  assert.equal(eventThread(second, new Map([[first.id, first], [second.id, second]])).earlier, first);
});
