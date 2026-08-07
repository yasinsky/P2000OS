import assert from "node:assert/strict";
import test from "node:test";
import { extractEmailDomain, matchSenderToCompany } from "../lib/email-intake/company-match";

const companies = [
  { id: "company-1", name: "CtrlPrint", websiteUrl: "https://www.ctrlprint.se/" },
  { id: "company-2", name: "Acme", websiteUrl: "https://acme.example.com" },
];

test("extractEmailDomain lowercases and isolates the domain", () => {
  assert.equal(extractEmailDomain("Sara.Punker@CtrlPrint.se"), "ctrlprint.se");
  assert.equal(extractEmailDomain("not-an-email"), null);
});

test("matches a sender domain to a ComPete company's website domain", () => {
  const match = matchSenderToCompany("sara.punker@ctrlprint.se", companies, []);
  assert.deepEqual(match, { companyId: "company-1", companyName: "CtrlPrint", confidence: 0.9 });
});

test("matches a subdomain sender to the parent company domain", () => {
  const match = matchSenderToCompany("news@mail.acme.example.com", companies, []);
  assert.equal(match?.companyId, "company-2");
});

test("never matches a common public webmail domain", () => {
  assert.equal(matchSenderToCompany("someone@gmail.com", companies, []), null);
});

test("a remembered not_company pattern always overrides the domain match", () => {
  const match = matchSenderToCompany(
    "sara.punker@ctrlprint.se",
    companies,
    [{ patternType: "not_company" }],
  );
  assert.equal(match, null);
});

test("returns null without a sender address or an unmatched domain", () => {
  assert.equal(matchSenderToCompany(null, companies, []), null);
  assert.equal(matchSenderToCompany("hello@unrelated-vendor.example", companies, []), null);
});
