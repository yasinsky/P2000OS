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

test("a legal suffix, a spelled-out date or a country adjective is not new detail", () => {
  assert.deepEqual(addedDetail("Workiva's headquarters are in Ames, Iowa, United States.", "Workiva Inc. is headquartered in Ames, Iowa, United States."), []);
  assert.deepEqual(addedDetail("Xplir noted that CSRD will be incorporated into Swedish legislation after the Swedish Parliament approved related proposals on May 29, 2024.", "The Swedish Parliament approved how CSRD will be incorporated into Swedish legislation on May 29, 2024.", [{ relationType: "geography", value: "Sweden" }, { relationType: "time_context", value: "2024-05-29" }]), []);
  assert.deepEqual(addedDetail("Workiva has customers in Europe.", "Workiva has customers in Europe.", [{ relationType: "geography", value: "Germany" }]), ["germany"], "a country the accepted text lacks is still detail");
  assert.deepEqual(addedDetail("Xplir noted the vote on May 29, 2024.", "Xplir noted the vote.", [{ relationType: "time_context", value: "2025-05-29" }]), ["2025-05-29"], "a different year is still detail");
});

test("a section label and a quoted sentence opener are not new names", () => {
  const accepted = "The Lucanet documentation states that some content was generated using AI and reviewed by Lucanet subject matter experts before publication.";
  const reworded = "The Lucanet Knowledge Base pages include the notice: 'This content was generated using AI and reviewed by Lucanet subject matter experts before publication.'";
  assert.deepEqual(addedDetail(accepted, reworded), []);
  assert.deepEqual(addedDetail(accepted, reworded.replace("Lucanet Knowledge", "Lucanet Premium Knowledge")), ["premium"], "a real name is still detail");
});

test("saying where it was seen on LinkedIn adds nothing; a claim about LinkedIn still does", () => {
  const known = "Joris van Leeuwen serves as Chief Revenue Officer (CRO) and Executive Board member at Lucanet.";
  assert.deepEqual(addedDetail(known, "Joris van Leeuwen is listed on Lucanet’s LinkedIn as Chief Revenue Officer (CRO) and Executive Board member."), []);
  assert.deepEqual(addedDetail("Lucanet offers a CRM integration.", "Lucanet offers a LinkedIn CRM integration."), ["linkedin"]);
});
