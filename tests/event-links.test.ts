import assert from "node:assert/strict";
import test from "node:test";
import { linkedKindLabel, relationFor, suggestLinks } from "../lib/competitive-intelligence/event-links";
import type { CiEvent } from "../lib/competitive-intelligence/events";

function event(partial: Partial<CiEvent> & { id: string }): CiEvent {
  return {
    companyId: "c1", companyName: "Co", companyCategory: "competitor", companyIsSelf: false, companyArchived: false,
    eventDate: "2026-08-12", datePrecision: "day", eventType: "other", appearanceRole: null, description: "x", context: null,
    state: "accepted", origin: "extracted", manualNote: null, sourceUrl: null, confidence: 90, rationale: null,
    supersedesId: null, supersededById: null, relation: null, relatedEventId: null, operationId: null, taskId: null,
    schemaVersion: null, rejectionReason: null, createdAt: "2026-11-30T10:00:00Z", reviewedAt: "2026-11-30T10:00:00Z",
    citations: [], dates: [], ...partial,
  };
}

const regulation = event({
  id: "r", companyId: "esma", companyCategory: "industry_governance",
  description: "Consultation deadline for technical-advice paper on KPIs under the Taxonomy Disclosures Delegated Act",
  eventDate: "2026-08-12",
  dates: [{ label: "Opens", date: "2026-07-01", datePrecision: "day" }, { label: "Deadline", date: "2026-08-12", datePrecision: "day" }],
});

test("a vendor webinar on the same topic is suggested as a vendor response", () => {
  const webinar = event({ id: "w", companyId: "v", description: "Webinar: preparing for the Taxonomy Disclosures Delegated Act KPIs", eventDate: "2026-09-02" });
  const unrelated = event({ id: "u", companyId: "v", description: "Vicosight rebranded its platform identity", eventDate: "2026-09-02" });
  const farAway = event({ id: "f", companyId: "v", description: "Webinar on Taxonomy Disclosures Delegated Act KPIs", eventDate: "2027-06-01" });
  const result = suggestLinks(regulation, [webinar, unrelated, farAway], new Set());
  assert.deepEqual(result.map((item) => item.event.id), ["w"]);
  assert.equal(result[0].relation, "vendor_response");
});

test("linked, rejected or own-version events are not suggested again", () => {
  const webinar = event({ id: "w", companyId: "v", description: "Webinar on Taxonomy Disclosures Delegated Act KPIs", eventDate: "2026-09-02" });
  assert.equal(suggestLinks(regulation, [webinar], new Set(["w"])).length, 0);
  assert.equal(suggestLinks(regulation, [webinar], new Set(), new Set(["w"])).length, 0);
  assert.equal(suggestLinks(regulation, [{ ...webinar, state: "proposed" }], new Set()).length, 0);
});

test("relation and kind labels read the way a person would", () => {
  assert.equal(relationFor(regulation, event({ id: "v", companyId: "v" })), "vendor_response");
  assert.equal(relationFor(event({ id: "a", companyId: "a" }), event({ id: "b", companyId: "b" })), "related");
  assert.equal(linkedKindLabel(event({ id: "1", description: "Vicosight ran an ESEF tagging webinar" })), "Webinar");
  assert.equal(linkedKindLabel(event({ id: "2", description: "Vicosight released a whitepaper on AI" })), "Whitepaper");
  assert.equal(linkedKindLabel(event({ id: "3", description: "Posted on LinkedIn about CSDR" })), "LinkedIn post");
  assert.equal(linkedKindLabel(event({ id: "4", description: "Vicosight published an article on reporting" })), "Blog post");
});
