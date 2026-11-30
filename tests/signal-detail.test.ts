import assert from "node:assert/strict";
import test from "node:test";
import { addedDetail, sharedShare } from "../lib/competitive-intelligence/signal-detail";

test("rewordings and narrower versions add no detail", () => {
  const accepted = "Oneflow is ISO 27001 certified; data never leaves the EU.";
  assert.deepEqual(addedDetail(accepted, "Oneflow says customer data never leaves the EU."), []);
  assert.deepEqual(addedDetail(accepted, "Oneflow holds ISO 27001 certification."), []);
});

test("numbers, dates, names and geography relations are detail", () => {
  const accepted = "Oneflow lets sales teams create offers from CRM opportunities.";
  assert.deepEqual(addedDetail(accepted, "Oneflow lets sales teams create offers from CRM opportunities on the Premium tier."), ["premium"]);
  assert.deepEqual(addedDetail(accepted, "Oneflow lets sales teams create offers from CRM opportunities since 2026-11-06."), ["20261106"]);
  assert.deepEqual(addedDetail(accepted, accepted, [{ relationType: "geography", value: "Germany" }]), ["germany"]);
  assert.deepEqual(addedDetail(accepted, accepted, [{ relationType: "role", value: "Sales" }]), []);
});

test("sharedShare measures how much of a proposal the accepted signal already says", () => {
  assert.ok(sharedShare("Procurement teams centralize vendor contracts and track obligations.", "Procurement teams can centralize vendor contracts.") > 0.6);
  assert.ok(sharedShare("Procurement teams centralize vendor contracts.", "Finance eliminates invoicing errors.") < 0.3);
});
