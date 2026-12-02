import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { companyCandidateOf, guessCompany } from "../lib/dataset-files";
import { applyIdentityPatch, carriesOwnDomain, companyIdentity, excerptNaming, isOwnUrl, namesCompany, nameKey, parseAliases, parseOwnedDomains, registrableHost } from "../lib/competitive-intelligence/company-identity";
import { assessSourceIdentity, trustTier } from "../lib/competitive-intelligence/source-discovery";
import { rankReleaseNotes, releaseNotesQueries } from "../lib/competitive-intelligence/discovery/release-notes-lane";
import { ownedDomainTargets, readDirectory, scoreDirectory } from "../lib/competitive-intelligence/discovery/customer-cases";
import { proposeGatedDownloads, type GatedDeps } from "../lib/competitive-intelligence/discovery/gated-downloads-flow";
import { D1DiscoveryRepository } from "../lib/competitive-intelligence/discovery/repository";
import { loadMentions } from "../lib/competitive-intelligence/mentions-server";

const vicosight = { name: "Vicosight", websiteUrl: "https://www.vicosight.com/", legalEntities: ["Vicosight AB"], aliases: ["CtrlPrint"], ownedDomains: ["ctrlprint.com"] };

test("a company is its name and the other names it is known by, on its website and the other domains it owns", () => {
  const identity = companyIdentity(vicosight);
  assert.deepEqual(identity.names, ["Vicosight", "CtrlPrint", "Vicosight AB"]);
  assert.deepEqual(identity.hosts, ["vicosight.com", "ctrlprint.com"]);
  assert.equal(registrableHost("https://release-notes.ctrlprint.com/x?y=1"), "ctrlprint.com");
  assert.equal(registrableHost("CtrlPrint.com"), "ctrlprint.com");
  assert.equal(registrableHost("shop.example.co.uk"), "example.co.uk");
  assert.equal(registrableHost("not a host"), null);
  assert.equal(isOwnUrl(vicosight, "https://release-notes.ctrlprint.com/"), true);
  assert.equal(isOwnUrl(vicosight, "https://ctrlprint.example.org/"), false);
  assert.equal(isOwnUrl({ name: "X", websiteUrl: "https://x.com" }, "https://release-notes.ctrlprint.com/"), false, "not declared, not owned");
});

test("only a person's own words name a company: addresses, links and mail headers do not", () => {
  const forwarded = "**From:** D <dmitriy@ctrlprint.se>\n**To:** ctrlprint.hi@inbound.pmm.zone\n\nNew release. Sent to sarah@ctrlprint.com\nSee https://ctrlprint.com/blog and ctrlprint.com";
  assert.equal(namesCompany(vicosight, forwarded), false);
  assert.equal(namesCompany(vicosight, `${forwarded}\n\nUnlike CtrlPrint, we ship monthly.`), true);
  assert.equal(excerptNaming(`${forwarded}\n\nUnlike CtrlPrint, we ship monthly.`, ["CtrlPrint"])?.excerpt, "Unlike CtrlPrint, we ship monthly.");
  assert.equal(excerptNaming(forwarded, ["CtrlPrint"]), null);
});

test("a sender's signature is not a mention, but a long text after a dash line is kept", () => {
  const signed = "# Fwd: Pulse\n\nHi, welcome to Pulse.\n\n--\n\nAileen Zhou\nBusiness Development\n\nCtrlPrint Australia\nLevel 27, Sydney\nctrlprint.net";
  assert.equal(namesCompany(vicosight, signed), false);
  assert.equal(excerptNaming(signed, ["CtrlPrint"]), null);
  assert.equal(namesCompany(vicosight, "Intro\n\n--\n\nUnlike CtrlPrint, we ship monthly."), false);
  const article = `Intro\n\n--\n\n${"A long section about reporting software. ".repeat(60)}\nUnlike CtrlPrint, we ship monthly.`;
  assert.equal(namesCompany(vicosight, article), true);
  assert.equal(namesCompany(vicosight, "Unlike CtrlPrint, we ship.\n\n--\n\nAileen Zhou"), true);
});

test("naming the company means any of its names, as a whole word, ignoring legal suffixes", () => {
  assert.equal(namesCompany(vicosight, "We moved from CtrlPrint AB to a new setup"), true);
  assert.equal(namesCompany(vicosight, "Print control for finance teams"), false);
  assert.equal(namesCompany(vicosight, "ctrlprinting is a different word"), false);
  assert.equal(nameKey("CtrlPrint AB"), nameKey("CtrlPrint"));
});

test("what a person types for names and domains is cleaned, and a non-domain is reported", () => {
  assert.deepEqual(parseOwnedDomains(["https://www.CtrlPrint.com/en", "ctrlprint.com", "", "nope"]), { domains: ["ctrlprint.com"], rejected: ["nope"] });
  assert.deepEqual(parseAliases(["CtrlPrint", " ctrlprint ", "  Print   Control  ", "x"]), ["CtrlPrint", "Print Control"]);
});

test("a page on an owned domain is the company's own (tier A); without the declaration it is another site", () => {
  const input = { candidateUrl: "https://release-notes.ctrlprint.com/", websiteUrl: "https://vicosight.com/", linkedFromOfficial: false, reciprocal: false };
  assert.equal(trustTier(input), "C");
  assert.equal(trustTier({ ...input, ownedHosts: ["ctrlprint.com"] }), "A");
  assert.equal(trustTier({ ...input, candidateUrl: "https://other.example/", ownedHosts: ["ctrlprint.com"] }), "C");
});

test("release-notes ranking treats the old brand's site as the company's own, and searches under the other name", () => {
  const hit = { url: "https://release-notes.ctrlprint.com/", title: "CtrlPrint release notes", origin: "search" as const };
  const context = { companyName: "Vicosight", aliases: ["CtrlPrint"], websiteUrl: "https://vicosight.com/", existingUrls: new Set<string>() };
  assert.equal(rankReleaseNotes([hit], context)[0]!.tier, "C");
  const owned = rankReleaseNotes([hit], { ...context, ownedDomains: ["ctrlprint.com"] })[0]!;
  assert.equal(owned.tier, "A");
  assert.match(owned.reasons.join(" "), /own domain/);
  assert.ok(releaseNotesQueries("Vicosight", ["CtrlPrint"]).includes('"CtrlPrint" release notes'));
  assert.equal(releaseNotesQueries("Vicosight", []).length, 2);
});

test("customer stories on the old brand's domain are looked for and counted as the company's own", () => {
  assert.deepEqual(ownedDomainTargets(["ctrlprint.com", "vicosight.com"], "https://vicosight.com/").slice(0, 2), ["https://ctrlprint.com/customers", "https://ctrlprint.com/case-studies"]);
  const html = `<a href="/customers/a">Acme Bank cuts its close</a><a href="/customers/b">Initech reports faster</a><a href="/customers/c">Globex standardises</a>`;
  const reading = readDirectory(html, "https://ctrlprint.com/customers");
  const context = { companyName: "Vicosight", websiteUrl: "https://vicosight.com/", existingUrls: new Set<string>() };
  assert.equal(scoreDirectory(reading, context)!.tier, "C");
  assert.equal(scoreDirectory(reading, { ...context, ownedDomains: ["ctrlprint.com"] })!.tier, "A");
});

test("a file, email or Slack message from or about the old brand is matched to the company", () => {
  const companies = [companyCandidateOf({ id: "v", ...vicosight }), companyCandidateOf({ id: "w", name: "Workiva", websiteUrl: "https://workiva.com/" })];
  assert.equal(guessCompany(companies, { senderEmail: "news@ctrlprint.com", fileName: "x.eml", subject: "Update", text: "" }).companyId, "v");
  assert.equal(guessCompany(companies, { senderEmail: null, fileName: "CtrlPrint pricing.pdf", subject: "", text: "" }).companyId, "v");
  assert.equal(guessCompany(companies, { senderEmail: null, fileName: "notes.md", subject: "", text: "CtrlPrint shipped a feature. CtrlPrint again." }).companyId, "v");
  // Without the declaration nothing connects them.
  const plain = [companyCandidateOf({ id: "v", name: "Vicosight", websiteUrl: "https://www.vicosight.com/" })];
  assert.equal(guessCompany(plain, { senderEmail: "news@ctrlprint.com", fileName: "x.eml", subject: "", text: "" }).companyId, null);
});

test("downloads are looked for on the company's other domains too", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES ('v', 'Vicosight', 'v', 'competitor', 'active', 'https://vicosight.com/', '[]', '[]', 'x', 'x')`).run();
    const pages: Record<string, string> = {
      "https://vicosight.com/": "<html><body>Home</body></html>",
      "https://ctrlprint.com/": `<html><body><a href="/resources">Resources</a></body></html>`,
      "https://ctrlprint.com/resources": `<ul><li><a href="/resources/cfo-guide">Get the e-book: The CFO guide to automated close</a></li></ul>`,
      "https://ctrlprint.com/resources/cfo-guide": `<html><head><title>The CFO guide</title></head><body><h1>The CFO guide</h1><form><input type="email" name="work_email"></form></body></html>`,
    };
    const deps: GatedDeps = {
      repository: new D1DiscoveryRepository(db), now: () => "2026-12-02T10:00:00.000Z",
      company: { id: "v", name: "Vicosight", websiteUrl: "https://vicosight.com/", status: "active", ownedDomains: ["ctrlprint.com"] },
      readHtml: async (url) => (pages[url] ? { html: pages[url]!, finalUrl: url } : null),
    };
    const result = await proposeGatedDownloads(deps, { origin: "on_demand" });
    assert.deepEqual(result.candidates.map((asset) => asset.url), ["https://ctrlprint.com/resources/cfo-guide"]);
    assert.equal(result.candidates[0]!.gate, "form");
  } finally { await mf.dispose(); }
});

test("mentions find other companies' evidence that names the company or another name it is known by, as whole words, and nothing else", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    for (const [id, name, site] of [["v", "Vicosight", "vicosight.com"], ["w", "Workiva", "workiva.com"], ["t", "Tangelo", "tangelo.example"]]) {
      await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
        VALUES (?, ?, ?, 'competitor', 'active', ?, '[]', '[]', 'x', 'x')`).bind(id, name, id, `https://${site}/`).run();
    }
    const add = (id: string, companyId: string, title: string, url: string, text: string, extra = "NULL") =>
      db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, media_type, published_at, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, duplicate_of_id, metadata_json, created_at)
        VALUES (?, ?, 1, ?, ?, ?, 'text/html', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z', 'x', ?, ?, ?, ${extra}, '{}', 'x')`).bind(id, companyId, url, url, title, text, `o-${id}`, `n-${id}`).run();
    await add("m1", "w", "Comparison", "https://workiva.com/compare", "Teams switching from CtrlPrint AB to us save time.");
    await add("m2", "t", "Alternatives", "https://tangelo.example/alt", "Vicosight is a competitor in this space.");
    await add("no1", "w", "Unrelated", "https://workiva.com/x", "Our ctrlprinting engine is not related.");
    await add("no2", "w", "Own pages", "https://ctrlprint.com/blog", "CtrlPrint announces a feature.");
    await add("no3", "w", "Duplicate", "https://workiva.com/dup", "CtrlPrint again.", "'m1'");
    await add("no4", "v", "Own evidence", "https://vicosight.com/about", "CtrlPrint is part of Vicosight.");
    await db.prepare("INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json, created_at) VALUES ('no5','w',1,'u','https://workiva.com/arch','Archived','text/html','2026-12-01','x','CtrlPrint archived','o5','n5','{}','x')").run();
    await db.prepare("INSERT INTO ci_evidence_archive (evidence_id, archived_at) VALUES ('no5', 'x')").run();

    // A forwarded newsletter: CtrlPrint appears only in the forwarder's and recipient's addresses, not in what the newsletter says.
    const envelope = "# Weekly update\n\n**From:** Dmitriy <dmitriy@ctrlprint.se>  \n**To:** ctrlprint.hi@inbound.pmm.zone\n\nHello, new reporting features this week.\n\nThis email was sent to sarah.punker@ctrlprint.com. Unsubscribe: https://x.example/u?e=sarah@ctrlprint.com";
    await db.prepare("INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json, created_at) VALUES ('env1','w',1,'u','https://workiva.com/news','Weekly update','text/html','2026-12-01','x',?,'o6','n6','{}','x')").bind(envelope).run();
    const mentions = await loadMentions(db, { id: "v", ...vicosight });
    assert.equal(mentions.some((mention) => mention.evidenceId === "env1"), false, "an address in a forwarded email's envelope is not a mention");
    assert.match(mentions.find((mention) => mention.evidenceId === "m1")!.excerpt, /CtrlPrint/);
    assert.deepEqual(mentions.map((mention) => mention.evidenceId).sort(), ["m1", "m2"]);
    assert.equal(mentions.find((mention) => mention.evidenceId === "m1")!.matched, "CtrlPrint");
    assert.equal(mentions.find((mention) => mention.evidenceId === "m2")!.companyName, "Tangelo");
    // The old brand's own domain is the company's own page, not a mention by someone else.
    assert.equal(mentions.some((mention) => mention.evidenceId === "no2"), false);
    assert.deepEqual(await loadMentions(db, { id: "v", name: "Vicosight", websiteUrl: "https://vicosight.com/" }).then((rows) => rows.map((row) => row.evidenceId)), ["m2"], "without the other name only the company's own name is searched");
    // A shared name: the page must also carry one of the company's domains. m2 names Vicosight with no domain; sh1 has one.
    await add("sh1", "w", "Rated", "https://workiva.com/rated", "Vicosight is well rated. More at vicosight.com/reviews for details.");
    assert.deepEqual(await loadMentions(db, { id: "v", name: "Vicosight", websiteUrl: "https://vicosight.com/", nameShared: true }).then((rows) => rows.map((row) => row.evidenceId)), ["sh1"]);
    await db.prepare("INSERT INTO ci_evidence_archive (evidence_id, archived_at) VALUES ('sh1', 'x')").run();
    // A legal entity named with its suffix finds pages that use the plain name: this is how production's Vicosight is set up.
    const legalOnly = await loadMentions(db, { id: "v", name: "Vicosight", websiteUrl: "https://vicosight.com/", legalEntities: ["CtrlPrint AB", "Vicosight AB"] });
    // (no2 sits on ctrlprint.com, which is only the company's own once that domain is declared.)
    assert.deepEqual(legalOnly.map((row) => row.evidenceId).sort(), ["m1", "m2", "no2"]);
    assert.equal(legalOnly.find((row) => row.evidenceId === "m1")!.matched, "CtrlPrint AB");
  } finally { await mf.dispose(); }
});

test("a company's other names and domains are saved, read back, and default to none", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
      VALUES ('v', 'Vicosight', 'v', 'competitor', 'active', 'https://vicosight.com/', '[]', '[]', 'x', 'x')`).run();
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const repository = new D1CompetitiveIntelligenceRepository(db);
    const before = (await repository.getCompany("v"))!;
    assert.equal(JSON.stringify([before.aliases, before.ownedDomains]), "[[],[]]");
    await repository.updateCompanyIdentity("v", { nameShared: false, aliases: ["CtrlPrint"], ownedDomains: ["ctrlprint.com"] }, "2026-12-02T10:00:00.000Z");
    const after = (await repository.getCompany("v"))!;
    assert.equal(JSON.stringify([after.aliases, after.ownedDomains, after.updatedAt]), JSON.stringify([["CtrlPrint"], ["ctrlprint.com"], "2026-12-02T10:00:00.000Z"]));
    assert.equal(JSON.stringify((await repository.listCompanies()).find((company) => company.id === "v")!.aliases), '["CtrlPrint"]');
  } finally { await mf.dispose(); }
});

test("a shared name is not enough: a file is matched to the company only when it also carries one of its domains", () => {
  const tangelo = { id: "t", name: "Tangelo", websiteUrl: "https://www.tangelo-software.com/", aliases: [] as string[], ownedDomains: [] as string[] };
  const other = { id: "o", name: "Zeta", websiteUrl: "https://zeta.example/", aliases: [] as string[], ownedDomains: [] as string[] };
  const bare = { fileName: "notes.md", subject: "Tangelo quantum library", text: "Tangelo ships a new release of its quantum library." };
  assert.equal(guessCompany([tangelo, other], bare).companyId, "t", "an ordinary company is matched by name");
  assert.equal(guessCompany([{ ...tangelo, nameShared: true }, other], bare).companyId, null, "a shared name alone is left for a person");
  const withSite = { ...bare, text: `${bare.text}\nRead more at https://info.tangelo-software.com/pulse` };
  assert.equal(guessCompany([{ ...tangelo, nameShared: true }, other], withSite).companyId, "t");
  assert.equal(guessCompany([{ ...tangelo, nameShared: true }, other], { ...bare, senderEmail: "hello@tangelo-software.com" }).companyId, "t", "its own sender domain still counts");
  assert.equal(carriesOwnDomain({ name: "Tangelo", websiteUrl: "https://www.tangelo-software.com/" }, "see TANGELO-SOFTWARE.com"), true);
  assert.equal(carriesOwnDomain({ name: "Tangelo", websiteUrl: "https://www.tangelo-software.com/" }, "tangelo.org"), false);
});

test("off its own domain a page about a shared name is never confirmed, however well it matches", () => {
  const page = { companyName: "Tangelo", aliases: [], tier: "C" as const, linkedFromOfficial: false, reciprocal: true, title: "Tangelo release notes", text: "Tangelo food banks, donors and reporting for charities", vocabulary: ["food banks", "donors"] };
  assert.equal(assessSourceIdentity(page).verdict, "confirmed");
  const shared = assessSourceIdentity({ ...page, nameShared: true });
  assert.equal(shared.verdict, "ambiguous");
  assert.match(shared.reasons.at(-1)!, /share this name/);
  assert.equal(assessSourceIdentity({ ...page, tier: "A", nameShared: true }).verdict, "confirmed", "the company's own domain is still trusted");
});

test("a save that names one field changes only that field; the shared-name flag can be set on its own", () => {
  const current = { aliases: ["CtrlPrint"], ownedDomains: ["ctrlprint.com"], nameShared: false };
  assert.deepEqual(applyIdentityPatch(current, { nameShared: true }), { aliases: ["CtrlPrint"], ownedDomains: ["ctrlprint.com"], nameShared: true, rejected: [] });
  assert.deepEqual(applyIdentityPatch({ ...current, nameShared: true }, { aliases: ["Print Control"] }), { aliases: ["Print Control"], ownedDomains: ["ctrlprint.com"], nameShared: true, rejected: [] });
  assert.deepEqual(applyIdentityPatch(current, { ownedDomains: ["ctrlprint.net, ctrlprint.se", "nope"] }).ownedDomains, ["ctrlprint.net", "ctrlprint.se"]);
  assert.deepEqual(applyIdentityPatch(current, { ownedDomains: ["nope"] }).rejected, ["nope"]);
  assert.equal(applyIdentityPatch(current, { aliases: [] }).aliases.length, 0, "an empty list clears, a missing field keeps");
  assert.equal(applyIdentityPatch(current, { nameShared: "yes" }).nameShared, false, "only a real boolean changes the flag");
});

test("a forward from a company's own staff is about the company the subject names, not the forwarder's", () => {
  const companies = [
    companyCandidateOf({ id: "v", name: "Vicosight", websiteUrl: "https://vicosight.com/", aliases: ["CtrlPrint"], ownedDomains: ["ctrlprint.se"] }),
    companyCandidateOf({ id: "t", name: "Tangelo", websiteUrl: "https://tangelo.example/" }),
    companyCandidateOf({ id: "w", name: "Workiva", websiteUrl: "https://workiva.com/" }),
  ];
  const sent = (subject: string, text = "Hello.", fileName = "mail.eml") => guessCompany(companies, { senderEmail: "dmitriy@ctrlprint.se", fileName, subject, text });
  assert.deepEqual(sent("Fwd: Tangelo Pulse"), { companyId: "t", confidence: 0.75 });
  assert.deepEqual(sent("Quarterly plan"), { companyId: "v", confidence: 0.92 }, "the company's own mail stays its own");
  assert.deepEqual(sent("Vicosight and Tangelo compared"), { companyId: "v", confidence: 0.92 }, "it names the sender's company too");
  assert.deepEqual(sent("Fwd: Tangelo vs Workiva"), { companyId: null, confidence: 0 }, "two others named: a person decides");
  assert.deepEqual(sent("Fwd: news", "Tangelo launched a thing."), { companyId: "v", confidence: 0.92 }, "a name only in the body does not override the sender");
});
