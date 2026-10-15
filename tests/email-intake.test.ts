import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import { Miniflare } from "miniflare";
import {
  createDeduplicationFingerprint,
  normalizeEmailAddress,
  parseEmailParticipant,
  parseForwardedEmail,
  sanitizeFilename,
  sha256,
} from "../lib/email-intake/parser";
import { classifyEmailLink, classifyResolvedLink, extractLinksFromHtml, isBrowserPreviewLabel } from "../supabase/functions/_shared/link-evidence.ts";
import { resolveStoredCompanyMatch } from "../lib/email-intake/company-match";
import { extractCampaignSignals } from "../lib/email-intake/link-signals";

const gmailForward = `Procurement objects to annual commitments. Keep this for packaging work.

---------- Forwarded message ---------
From: Jane Smith <jane@Customer.COM>
Date: 3 August 2026 at 14:32
Subject: Re: Enterprise proposal
To: Alex <alex@example.com>
Cc: Finance <finance@example.com>

We need a quarterly commitment option before legal can approve the proposal.`;

test("address normalization preserves the local part and lowercases the domain", () => {
  assert.equal(normalizeEmailAddress("  First.Last+Tag@Example.COM "), "First.Last+Tag@example.com");
});

test("participant parsing separates display name, raw address, and normalized address", () => {
  assert.deepEqual(parseEmailParticipant("Jane Smith <jane@Customer.COM>"), {
    displayName: "Jane Smith",
    emailRaw: "jane@Customer.COM",
    emailNormalized: "jane@customer.com",
  });
});

test("Gmail forwarding parser separates user note, original headers, and body", () => {
  const parsed = parseForwardedEmail(gmailForward);
  assert.equal(parsed.boundary.type, "gmail_forward");
  assert.equal(parsed.note.text, "Procurement objects to annual commitments. Keep this for packaging work.");
  assert.equal(parsed.original.sender.value?.emailNormalized, "jane@customer.com");
  assert.equal(parsed.original.subject.value, "Re: Enterprise proposal");
  assert.match(parsed.original.bodyText.value ?? "", /quarterly commitment option/);
  assert.equal(parsed.original.recipients.value?.[0]?.emailNormalized, "alex@example.com");
  assert.equal(parsed.original.cc.value?.[0]?.emailNormalized, "finance@example.com");
  assert.ok(parsed.overallConfidence >= 0.9);
  assert.deepEqual(parsed.warnings, []);
});

test("Apple Mail and Outlook boundaries are recognized deterministically", () => {
  const apple = parseForwardedEmail(`A note\n\nBegin forwarded message:\nFrom: A <a@example.com>\nDate: 2026-08-03T10:00:00Z\nSubject: Apple forward\nTo: b@example.com\n\nBody`);
  const outlook = parseForwardedEmail(`-----Original Message-----\nFrom: A <a@example.com>\nSent: 3 August 2026 10:00\nTo: b@example.com\nSubject: Outlook forward\n\nBody`);
  assert.equal(apple.boundary.type, "apple_forward");
  assert.equal(outlook.boundary.type, "outlook_original");
});

test("localized forwarded headers are parsed only for explicit supported labels", () => {
  const parsed = parseForwardedEmail(`---------- Forwarded message ---------\nFrån: Anna <anna@example.se>\nSkickat: 2026-08-03T09:00:00Z\nTill: pmm@example.com\nÄmne: Lokalt test\n\nKälltext`);
  assert.equal(parsed.original.sender.value?.emailNormalized, "anna@example.se");
  assert.equal(parsed.original.subject.value, "Lokalt test");
});

test("missing boundary stays uncertain and does not invent source metadata", () => {
  const parsed = parseForwardedEmail("A body without a forwarded header block.");
  assert.equal(parsed.boundary.type, null);
  assert.equal(parsed.original.sender.value, null);
  assert.equal(parsed.original.subject.value, null);
  assert.ok(parsed.overallConfidence < 0.4);
  assert.equal(parsed.warnings[0]?.code, "FORWARD_BOUNDARY_NOT_FOUND");
});

test("deduplication fingerprints are stable and user scoped", async () => {
  const input = { userId: "one", subject: "Subject", sender: "a@example.com", sentAt: "2026-08-03T10:00:00Z", bodyText: "Body" };
  const first = await createDeduplicationFingerprint(input);
  const repeated = await createDeduplicationFingerprint(input);
  const anotherUser = await createDeduplicationFingerprint({ ...input, userId: "two" });
  assert.equal(first, repeated);
  assert.notEqual(first, anotherUser);
  assert.equal(first.length, 64);
});

test("source hashing and attachment filename sanitization are deterministic", async () => {
  assert.equal(await sha256("source"), await sha256("source"));
  assert.equal(sanitizeFilename("../../Q3 plan<script>.pdf"), "Q3 plan_script_.pdf");
  assert.equal(sanitizeFilename(".."), "attachment");
});

test("classifyResolvedLink routes map/directions destinations to utility, not the content catch-all", () => {
  assert.equal(
    classifyResolvedLink("https://www.google.com/maps/search/Roholmsvej+10F?entry=gmail&source=g"),
    "utility",
  );
  assert.equal(classifyResolvedLink("https://maps.apple.com/?q=Roholmsvej+10F"), "utility");
  assert.equal(classifyResolvedLink("https://goo.gl/maps/abc123"), "utility");
  // A plain google.com link with no /maps path is still ordinary content
  // (e.g. a Google Doc or Workspace link), not every google.com host.
  assert.equal(classifyResolvedLink("https://www.google.com/search?q=acme"), "content");
});

test("classifyResolvedLink still recognizes social and tracking destinations alongside the new utility bucket", () => {
  assert.equal(classifyResolvedLink("https://www.instagram.com/p/abc123/"), "social");
  assert.equal(classifyResolvedLink("https://www.linkedin.com/company/tangelo-software/"), "social");
  assert.equal(classifyEmailLink({ url: "https://linkedin.com/in/jane-doe", label: "LinkedIn" }), "social");
  assert.equal(classifyResolvedLink("https://click.example.com/wf/click?upn=abc"), "tracking");
  assert.equal(classifyResolvedLink("https://www.acme-widgets.com/whitepaper"), "content");
});

test("HTML link extraction uses a linked image's alt text as its label", () => {
  const [link] = extractLinksFromHtml(
    '<a href="https://www.linkedin.com/company/tangelo-software"><img src="linkedin.png" alt="LinkedIn"></a>',
    "",
  );
  assert.equal(link.label, "LinkedIn");
});

test("campaign signals retain useful UTM context and exclude opaque click IDs", () => {
  assert.deepEqual(
    extractCampaignSignals("https://tangelo-software.com/?utm_campaign=11170973-WEBCTA%20-%20Website%20CTAs&utm_medium=email&_hsenc=secret"),
    [
      { key: "utm_medium", label: "Medium", value: "email" },
      { key: "utm_campaign", label: "Campaign", value: "11170973-WEBCTA - Website CTAs" },
    ],
  );
});

test("saved company matches rebind only to one unambiguous active company name", () => {
  const stored = { companyId: "remote-id", companyName: " Tangelo ", confidence: 0.9 };
  assert.deepEqual(resolveStoredCompanyMatch(stored, [
    { id: "local-id", name: "Tangelo", websiteUrl: "https://tangelo-software.com" },
  ]), { companyId: "local-id", companyName: "Tangelo", confidence: 0.9 });
  assert.equal(resolveStoredCompanyMatch(stored, [
    { id: "one", name: "Tangelo", websiteUrl: null },
    { id: "two", name: "tangelo", websiteUrl: null },
  ]), null);
  assert.deepEqual(resolveStoredCompanyMatch(stored, [
    { id: "current", name: "Tangelo Software", websiteUrl: "https://tangelo-software.com" },
  ], "news@updates.tangelo-software.com"), {
    companyId: "current", companyName: "Tangelo Software", confidence: 0.9,
  });
});

test("classifyResolvedLink routes scheduling/booking destinations to utility", () => {
  assert.equal(classifyResolvedLink("https://calendar.app.google/cJAmcGUxMoHm3RtW8"), "utility");
  assert.equal(
    classifyResolvedLink("https://calendar.google.com/calendar/appointments/schedules/AcZ123"),
    "utility",
  );
  assert.equal(classifyResolvedLink("https://calendly.com/acme/intro-call"), "utility");
});

test("isBrowserPreviewLabel recognizes common ESP phrasing for the rendered-page link", () => {
  assert.equal(isBrowserPreviewLabel("View in browser"), true);
  assert.equal(isBrowserPreviewLabel("Trouble viewing this email?"), true);
  assert.equal(isBrowserPreviewLabel("View this email online"), true);
  assert.equal(isBrowserPreviewLabel("Learn more"), false);
  assert.equal(isBrowserPreviewLabel(null), false);
});

test("classifyEmailLink recognizes Instagram, map, and scheduling destinations by shape before any fetch, instead of leaving them unclassified or tracking", () => {
  assert.equal(
    classifyEmailLink({ url: "https://www.instagram.com/p/Db-Y463MJ35/", label: null }),
    "social",
  );
  assert.equal(
    classifyEmailLink({ url: "https://www.google.com/maps/search/100+Barangaroo+Avenue,+Sydney?entry=gmail&source=g", label: "100 Barangaroo Avenue, Sydney" }),
    "utility",
  );
  assert.equal(
    classifyEmailLink({ url: "https://calendar.app.google/cJAmcGUxMoHm3RtW8", label: "Book a meeting with me" }),
    "utility",
  );
});

test("classifyEmailLink leaves a labeled 'View in browser' link unclassified even when its URL is shaped exactly like the surrounding ESP click-tracking redirects", () => {
  // Same info./e3t/ shape a Pardot-style ESP uses for every link in the
  // template, including this one -- the label is what keeps it out of the
  // permanent "tracking" bucket so Sequence 2 gets a chance to resolve it.
  const trackingShapedViewInBrowser = {
    url: "https://info.tangelo-software.com/e3t/Ctc/DN+113/d168fW04/VWrCZt6BfW-Lw1rZsN_65-pvWW3Dl4Sm5yf3B9MyCDn25nR32W8wM7ks6lZ3pGW2",
    label: "View in browser",
  };
  assert.equal(classifyEmailLink(trackingShapedViewInBrowser), "unclassified");
  // The exact same host/path shape with an ordinary content label is still
  // (correctly, for now) shape-classified tracking -- Sequence 2's widened
  // resolution scope is what recovers it, not this function.
  assert.equal(
    classifyEmailLink({ url: trackingShapedViewInBrowser.url, label: "Learn more" }),
    "tracking",
  );
});

test("captured-email text is stored without link URLs and repeat captures are idempotent in real D1", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB");
    for (const file of ["drizzle/0004_competitive_intelligence.sql", "drizzle/0016_industry_governance_analysis.sql"]) {
      for (const sql of (await readFile(file, "utf8")).split("--> statement-breakpoint")) {
        if (sql.trim()) await db.prepare(sql).run();
      }
    }
    await db.prepare("INSERT INTO ci_companies (id, name, slug) VALUES ('company-1', 'Acme', 'acme')").run();
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const repository = new D1CompetitiveIntelligenceRepository(db as unknown as D1Database);
    repository.getCompany = async (id) => ({ id, category: "competitor" } as never);
    const Service = loadCiService();
    const service = new Service({ repository });
    const fallback = {
      companyId: "company-1", emailId: "email-2", title: "Forwarded email",
      content: "New pricing. https://click.example.com/track?token=secret-retry-token",
    };
    const first = await service.capturePlainText(fallback);
    const second = await service.capturePlainText(fallback);
    assert.equal(first.evidenceId, second.evidenceId);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM ci_evidence").first<{ n: number }>())?.n, 1);
    const stored = await db.prepare("SELECT original_content, metadata_json FROM ci_evidence WHERE id = ?").bind(first.evidenceId).first<{ original_content: string; metadata_json: string }>();
    assert.doesNotMatch(JSON.stringify(stored), /secret-retry-token|https:\/\//);
    assert.match(stored!.original_content, /New pricing/);
  } finally {
    await mf.dispose();
  }
});
