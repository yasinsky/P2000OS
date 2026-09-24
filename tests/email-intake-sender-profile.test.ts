import assert from "node:assert/strict";
import test from "node:test";
import {
  applyLinkRulesToEvidence,
  buildSenderProfile,
  linkSignature,
  planLinkResolution,
  suggestLinkRules,
} from "../lib/email-intake/sender-profile";
import type {
  EmailIntakeFeedbackEvent,
  EmailIntakeLinkEvidence,
  EmailIntakeSenderLinkRule,
} from "../lib/email-intake/types";

const SENDER = "news@link.members.babbel.com";

function dismissalEvent(overrides: {
  emailId: string;
  signature: string;
  createdAt: string;
  eventType?: EmailIntakeFeedbackEvent["eventType"];
  rawUrl?: string;
  label?: string | null;
}): EmailIntakeFeedbackEvent {
  return {
    id: `${overrides.emailId}-${overrides.createdAt}`,
    eventType: overrides.eventType ?? "link_dismissed",
    emailId: overrides.emailId,
    senderEmailNormalized: SENDER,
    senderDomain: "link.members.babbel.com",
    targetRef: overrides.signature,
    beforeValue: null,
    afterValue: {
      linkId: `link-${overrides.emailId}`,
      rawUrl: overrides.rawUrl ?? "https://link.members.babbel.com/u/nrd.php?abc",
      label: overrides.label ?? "View in browser",
    },
    createdAt: overrides.createdAt,
  };
}

function linkRow(overrides: Partial<EmailIntakeLinkEvidence> = {}): EmailIntakeLinkEvidence {
  return {
    id: "link-1",
    rawUrl: "https://link.members.babbel.com/u/nrd.php?abc",
    resolvedUrl: null,
    category: "tracking",
    label: "View in browser",
    position: 0,
    contentType: null,
    storedContentPath: null,
    normalizedText: null,
    fetchedAt: null,
    isBrowserPreview: true,
    dismissedAt: null,
    ...overrides,
  };
}

function rule(overrides: Partial<EmailIntakeSenderLinkRule> = {}): EmailIntakeSenderLinkRule {
  return {
    id: "rule-1",
    senderEmailNormalized: SENDER,
    linkSignature: linkSignature(linkRow()),
    action: "dismiss",
    category: null,
    description: "“View in browser” links on link.members.babbel.com",
    observationCount: 3,
    appliedCount: 0,
    lastAppliedAt: null,
    createdAt: "2026-09-24T10:00:00.000Z",
    ...overrides,
  };
}

test("link signatures collapse per-send tokens so the same link matches across emails", () => {
  const first = linkSignature({ rawUrl: "https://go.example.com/e3t/Ctc/ABCDEFGHIJKLMNOP/x", label: "Learn more" });
  const second = linkSignature({ rawUrl: "https://go.example.com/e3t/Ctc/ZYXWVUTSRQPONMLK/x", label: "Learn more" });
  assert.equal(first, second);
  assert.match(first, /^go\.example\.com\/e3t\/ctc\/\*\/x#link$/);
});

test("the same ESP path keeps separate identities per label class", () => {
  const browserPreview = linkSignature({ rawUrl: "https://link.members.babbel.com/u/nrd.php?a=1", label: "View in browser" });
  const unsubscribe = linkSignature({ rawUrl: "https://link.members.babbel.com/u/nrd.php?a=2", label: "Unsubscribe" });
  assert.notEqual(browserPreview, unsubscribe);
});

test("a rule is only suggested once the same link is dismissed in enough separate emails", () => {
  const signature = linkSignature(linkRow());
  const events = [
    dismissalEvent({ emailId: "email-1", signature, createdAt: "2026-09-21T10:00:00.000Z" }),
    dismissalEvent({ emailId: "email-2", signature, createdAt: "2026-09-22T10:00:00.000Z" }),
  ];
  assert.deepEqual(suggestLinkRules({ senderEmailNormalized: SENDER, events, existingRules: [] }), []);

  events.push(dismissalEvent({ emailId: "email-3", signature, createdAt: "2026-09-23T10:00:00.000Z" }));
  const [suggestion] = suggestLinkRules({ senderEmailNormalized: SENDER, events, existingRules: [] });
  assert.equal(suggestion.observationCount, 3);
  assert.equal(suggestion.linkSignature, signature);
  assert.equal(suggestion.action, "dismiss");
});

test("repeated dismissals inside one email count once", () => {
  const signature = linkSignature(linkRow());
  const events = ["10:00", "11:00", "12:00"].map((time) =>
    dismissalEvent({ emailId: "email-1", signature, createdAt: `2026-09-21T${time}:00.000Z` }));
  assert.deepEqual(suggestLinkRules({ senderEmailNormalized: SENDER, events, existingRules: [] }), []);
});

test("a later restore in the same email cancels that email's dismissal", () => {
  const signature = linkSignature(linkRow());
  const events = [
    dismissalEvent({ emailId: "email-1", signature, createdAt: "2026-09-21T10:00:00.000Z" }),
    dismissalEvent({ emailId: "email-2", signature, createdAt: "2026-09-22T10:00:00.000Z" }),
    dismissalEvent({ emailId: "email-3", signature, createdAt: "2026-09-23T10:00:00.000Z" }),
    dismissalEvent({ emailId: "email-3", signature, createdAt: "2026-09-23T11:00:00.000Z", eventType: "link_restored" }),
  ];
  assert.deepEqual(suggestLinkRules({ senderEmailNormalized: SENDER, events, existingRules: [] }), []);
});

test("an existing rule is never re-suggested", () => {
  const signature = linkSignature(linkRow());
  const events = ["email-1", "email-2", "email-3"].map((emailId, index) =>
    dismissalEvent({ emailId, signature, createdAt: `2026-09-2${index + 1}T10:00:00.000Z` }));
  assert.deepEqual(
    suggestLinkRules({ senderEmailNormalized: SENDER, events, existingRules: [rule({ linkSignature: signature })] }),
    [],
  );
});

test("a confirmed rule removes the outbound fetch for matching links only", () => {
  const matching = linkRow({ id: "link-1" });
  const other = linkRow({ id: "link-2", rawUrl: "https://link.members.babbel.com/u/nrd.php?z", label: "Unsubscribe" });
  const decisions = planLinkResolution({ links: [matching, other], rules: [rule()] });
  assert.equal(decisions[0].action, "skip");
  assert.equal(decisions[1].action, "fetch");
});

test("observation without a confirmed rule never skips a fetch", () => {
  assert.deepEqual(
    planLinkResolution({ links: [linkRow()], rules: [] }),
    [{ linkId: "link-1", action: "fetch" }],
  );
});

test("a rule dismisses matching links for display, and an explicit restore wins", () => {
  const links = [linkRow({ id: "link-1" }), linkRow({ id: "link-2" })];
  const overlaid = applyLinkRulesToEvidence({ links, rules: [rule()], restoredLinkIds: ["link-2"] });
  assert.equal(overlaid[0].dismissedAt, "2026-09-24T10:00:00.000Z");
  assert.equal(overlaid[0].learnedRule?.ruleId, "rule-1");
  assert.equal(overlaid[1].dismissedAt, null);
  assert.equal(overlaid[1].learnedRule, null);
});

test("the sender profile summarizes redirect hosts, category mix and dismissal rate", () => {
  const profile = buildSenderProfile({
    senderEmailNormalized: SENDER,
    events: [
      dismissalEvent({ emailId: "email-1", signature: "sig", createdAt: "2026-09-21T10:00:00.000Z" }),
      {
        id: "correction-1",
        eventType: "field_corrected",
        emailId: "email-1",
        senderEmailNormalized: SENDER,
        senderDomain: "link.members.babbel.com",
        targetRef: "subject",
        beforeValue: "Fwd: Babbel",
        afterValue: "Babbel lifetime subscription",
        createdAt: "2026-09-22T10:00:00.000Z",
      },
    ],
    links: [
      linkRow({ id: "a", dismissedAt: "2026-09-21T10:00:00.000Z" }),
      linkRow({ id: "b", category: "content", rawUrl: "https://babbel.com/pricing" }),
    ],
    confirmedCompanyName: "Babbel",
  });
  assert.equal(profile.senderDomain, "link.members.babbel.com");
  assert.deepEqual(profile.redirectHosts, ["babbel.com", "link.members.babbel.com"]);
  assert.equal(profile.categoryMix.tracking, 1);
  assert.equal(profile.categoryMix.content, 1);
  assert.equal(profile.dismissedLinkRate, 0.5);
  assert.equal(profile.confirmedCompanyName, "Babbel");
  // Link dismissals are not corrections; only judgement events become few-shot context.
  assert.deepEqual(profile.recentCorrections.map((correction) => correction.target), ["subject"]);
});
