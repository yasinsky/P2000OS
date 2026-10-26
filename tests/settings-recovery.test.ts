import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { loadIntakeSettings, type IntakeSettings } from "../lib/email-intake/settings";
import { sendManualGuideEmail, sendPostVerificationGuideEmail } from "../lib/email-intake/lifecycle-emails";
import type { GuideDelivery } from "../lib/email-intake/guide-delivery";
import { normalizeEmail } from "../lib/email-intake/address";

const require = createRequire(import.meta.url);
const address = { id: "address-1", email_raw: "Buyer@EXAMPLE.test", is_verified: true, disabled_at: null, created_at: "2026-10-26T00:00:00Z" };
const user = { id: "user-1", email: "Buyer@example.test" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function intakeClient(fail?: string, rejects = false) {
  return createClient("https://fixture.example.test", "fixture-key", { global: { fetch: async (input) => {
    const table = new URL(String(input)).pathname.split("/").at(-1);
    if (table === fail) {
      if (rejects) throw new Error("fixture network unavailable");
      return json({ message: "fixture read unavailable" }, 503);
    }
    if (table === "ei_capture_handles") return json({ handle: "existing-alias" });
    if (table === "ei_verified_email_addresses") return json([address]);
    if (table === "ei_guide_deliveries") return json([]);
    throw new Error(`Unexpected fixture request: ${table}`);
  } } });
}

function loadModule<T>(path: string, stubs: Record<string, unknown>) {
  const exports: Record<string, unknown> = {};
  runInNewContext(ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, {
    exports, process, console, URL, Date, Error,
    fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
    require: (id: string) => {
      if (id in stubs) return stubs[id];
      if (id === "react" || id === "react/jsx-runtime" || id === "next/server" || id === "zod") return require(id);
      throw new Error(`Missing fixture boundary: ${id}`);
    },
  }, { filename: path });
  return exports as T;
}

function renderIntake(props: IntakeSettings) {
  const action = (name: string) => function FixtureAction(properties: Record<string, unknown>) { return createElement("button", null, name, properties.email as ReactNode); };
  const { EmailIntakeSettings } = loadModule<{ EmailIntakeSettings: (props: IntakeSettings) => ReactNode }>("components/rail/email-intake-settings.tsx", {
    "../email-intake-settings-actions": {
      AddVerifiedAddressForm: action("Add sender"), CaptureAddressManager: action("Manage alias"),
      GuideEmailButton: action("Send guide"), VerifiedAddressRowActions: action("Sender action"),
    },
    "../../supabase/functions/_shared/capture-address": { formatCaptureAddress: (handle: string) => `${handle}.hi@fixture.test` },
    "../../lib/supabase/server": { SESSION_UNAVAILABLE_MESSAGE: { unavailable: "Email capture could not be reached." } },
    "../settings-retry": { SettingsRetry: () => createElement("button", null, "Retry settings") },
    "./primitives": {
      Card: ({ title, children }: { title: string; children: ReactNode }) => createElement("section", null, title, children),
      Pill: ({ children }: { children: ReactNode }) => createElement("span", null, children),
      ButtonLink: ({ children }: { children: ReactNode }) => createElement("a", null, children),
    },
  });
  return renderToStaticMarkup(createElement(EmailIntakeSettings, props));
}

test("each intake read fails independently without masquerading as unconfigured", async () => {
  for (const resource of ["ei_capture_handles", "ei_verified_email_addresses", "ei_guide_deliveries"]) {
    for (const rejects of [false, true]) {
      const settings = await loadIntakeSettings({ supabase: intakeClient(resource, rejects), user });
      assert.ok(!settings.unavailableReason);
      assert.equal(settings.handle.available, resource !== "ei_capture_handles");
      assert.equal(settings.addresses.available, resource !== "ei_verified_email_addresses");
      assert.equal(settings.guide.available, resource !== "ei_guide_deliveries");
      const html = renderIntake(settings);
      assert.match(html, /Retry settings/);
      assert.match(html, /Existing settings have not been changed/);
      assert.equal(html.includes("Manage alias"), resource !== "ei_capture_handles");
      assert.equal(html.includes("Add sender"), resource !== "ei_verified_email_addresses");
      assert.equal(html.includes("Send guide"), resource === "ei_capture_handles");
      if (resource === "ei_verified_email_addresses") assert.doesNotMatch(html, /Add the address you/);
    }
  }
  const restored = await loadIntakeSettings({ supabase: intakeClient(), user });
  assert.match(renderIntake(restored), /Manage alias/);
  assert.doesNotMatch(renderIntake(restored), /could not be loaded/);
});

test("session unavailable is recoverable and no setup controls are rendered", () => {
  const html = renderIntake({ unavailableReason: "unavailable" });
  assert.match(html, /Retry settings/);
  assert.doesNotMatch(html, /Manage alias|Add sender|Send guide/);
});

type LedgerRow = GuideDelivery & { attemptId: string; userId: string; emailType: string };
function ledger() {
  const rows = new Map<string, LedgerRow>();
  let finishFails = false;
  let claimFails = false;
  const client = createClient("https://fixture.example.test", "fixture-service", { global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.includes("/rpc/")) {
      const args = JSON.parse(String(init?.body));
      const key = `${args.target_user_id}/${args.target_email_type}/${args.target_recipient}`;
      const row = rows.get(key);
      if (url.pathname.endsWith("claim_ei_guide_delivery")) {
        if (claimFails) return json({ message: "claim failed" }, 500);
        if (row && !["requested", "failed"].includes(row.state)) return json(false);
        rows.set(key, { recipient: args.target_recipient, userId: args.target_user_id, emailType: args.target_email_type, state: "sending", attemptId: args.target_attempt_id, updated_at: new Date().toISOString() });
        return json(true);
      }
      if (url.pathname.endsWith("finish_ei_guide_delivery")) {
        if (finishFails) return json({ message: "write failed" }, 500);
        if (!row || row.state !== "sending" || row.attemptId !== args.target_attempt_id) return json(false);
        row.state = args.target_state;
        return json(true);
      }
    } else if (url.pathname.endsWith("ei_guide_deliveries")) {
      const value = (name: string) => url.searchParams.get(name)?.replace(/^eq\./, "");
      const row = rows.get(`${value("user_id")}/${value("email_type")}/${value("recipient")}`);
      return row ? json(row) : json({ message: "missing" }, 404);
    }
    throw new Error(`Unexpected fixture ledger request: ${url.pathname}`);
  } } });
  return { client, rows, failFinish: () => { finishFails = true; }, failClaim: () => { claimFails = true; } };
}

async function withPostmark(run: (sent: string[], respond: (handler: (email: string) => Response | Promise<Response>) => void) => Promise<void>) {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.POSTMARK_SERVER_TOKEN;
  const originalFrom = process.env.POSTMARK_VERIFICATION_FROM_EMAIL;
  process.env.POSTMARK_SERVER_TOKEN = "fixture-no-live-token";
  process.env.POSTMARK_VERIFICATION_FROM_EMAIL = "fixture@example.test";
  const sent: string[] = [];
  let handler: (email: string) => Response | Promise<Response> = () => json({ ErrorCode: 0, MessageID: "fixture-message" });
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "https://api.postmarkapp.com/email");
    const body = JSON.parse(String(init?.body));
    sent.push(body.To);
    return handler(body.To);
  };
  try {
    await run(sent, (respond) => { handler = respond; });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.POSTMARK_SERVER_TOKEN; else process.env.POSTMARK_SERVER_TOKEN = originalToken;
    if (originalFrom === undefined) delete process.env.POSTMARK_VERIFICATION_FROM_EMAIL; else process.env.POSTMARK_VERIFICATION_FROM_EMAIL = originalFrom;
  }
}

test("provider rejection retries only failed recipients; new verified recipients are not skipped", async () => withPostmark(async (sent, respond) => {
  const db = ledger();
  const input = { userId: user.id, emails: ["Buyer@EXAMPLE.test", "other@example.test", "Buyer@example.test"] };
  respond((email) => email.startsWith("other") ? json({ ErrorCode: 300 }, 422) : json({ ErrorCode: 0, MessageID: "ok" }));
  const first = await sendManualGuideEmail(db.client, input);
  assert.equal(first.complete, false);
  assert.equal(first.sent, true);
  assert.deepEqual(first.deliveries.map((item) => item.state), ["sent", "failed"]);
  respond(() => json({ ErrorCode: 0, MessageID: "retry-ok" }));
  const second = await sendManualGuideEmail(db.client, input);
  assert.equal(second.complete, true);
  assert.deepEqual(second.recipients, ["other@example.test"]);
  const third = await sendManualGuideEmail(db.client, { ...input, emails: [...input.emails, "new@example.test"] });
  assert.deepEqual(third.recipients, ["new@example.test"]);
  const fourth = await sendManualGuideEmail(db.client, input);
  assert.equal(fourth.sent, false);
  assert.equal(fourth.complete, true);
  assert.deepEqual(sent, ["Buyer@example.test", "other@example.test", "other@example.test", "new@example.test"]);
}));

test("concurrent requests reserve each recipient once and owners remain independent", async () => withPostmark(async (sent) => {
  const db = ledger();
  const input = { userId: user.id, emails: ["buyer@example.test"] };
  await Promise.all([sendManualGuideEmail(db.client, input), sendManualGuideEmail(db.client, input)]);
  assert.equal(sent.length, 1);
  await sendManualGuideEmail(db.client, { ...input, userId: "user-2" });
  assert.equal(sent.length, 2);
}));

test("transport errors, 5xx, malformed and incomplete acknowledgements remain unknown, not retryable", async () => {
  for (const failure of [
    () => { throw new Error("lost provider response"); },
    () => json({}, 503),
    () => new Response("bad json"),
    () => json({ ErrorCode: 0 }),
  ]) await withPostmark(async (sent, respond) => {
    const db = ledger();
    respond(failure);
    const input = { userId: user.id, emails: ["buyer@example.test"] };
    const first = await sendManualGuideEmail(db.client, input);
    assert.equal(first.sent, false);
    assert.equal(first.deliveries[0].state, "unknown");
    await sendManualGuideEmail(db.client, input);
    assert.equal(sent.length, 1);
  });
});

test("provider application rejection and missing configuration are retryable failures", async () => withPostmark(async (sent, respond) => {
  const db = ledger();
  const input = { userId: user.id, emails: ["buyer@example.test"] };
  respond(() => json({ ErrorCode: 300 }));
  assert.equal((await sendManualGuideEmail(db.client, input)).deliveries[0].state, "failed");
  delete process.env.POSTMARK_SERVER_TOKEN;
  assert.equal((await sendManualGuideEmail(db.client, input)).deliveries[0].state, "failed");
  assert.equal(sent.length, 1);
}));

test("failed ledger writes cannot become success and an accepted send with lost persistence is not resent", async () => withPostmark(async (sent) => {
  const db = ledger();
  db.failFinish();
  const input = { userId: user.id, emails: ["buyer@example.test"] };
  await assert.rejects(sendManualGuideEmail(db.client, input), /Could not persist/);
  const retry = await sendManualGuideEmail(db.client, input);
  assert.equal(retry.sent, false);
  assert.equal(retry.deliveries[0].state, "sending");
  assert.equal(sent.length, 1);
  const unavailable = ledger();
  unavailable.failClaim();
  await assert.rejects(sendManualGuideEmail(unavailable.client, input), /Could not reserve/);
  assert.equal(sent.length, 1);
  await sendPostVerificationGuideEmail(unavailable.client, { userId: user.id, email: input.emails[0] });
}));

test("recipient normalization preserves existing local-part semantics", () => {
  assert.equal(normalizeEmail(" Buyer+alias@EXAMPLE.test "), "Buyer+alias@example.test");
});

type ClickProps = { children?: ReactNode; onClick?: () => void; disabled?: boolean };
function button(tree: ReactNode, name: string): ClickProps {
  const found: ClickProps[] = [];
  function visit(node: ReactNode) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isValidElement<ClickProps>(node)) return;
    if (node.type === "button" && String(node.props.children).includes(name)) found.push(node.props);
    visit(node.props.children);
  }
  visit(tree);
  assert.equal(found.length, 1, `Expected one ${name} button: ${renderToStaticMarkup(tree)}`);
  return found[0];
}

function actionHarness() {
  const state: unknown[] = [];
  let cursor = 0;
  let work: Promise<void> | undefined;
  const { GuideEmailButton, VerifiedAddressRowActions } = loadModule<{
    GuideEmailButton: (props: { initialDeliveries: GuideDelivery[]; verifiedEmails: string[] }) => ReactNode;
    VerifiedAddressRowActions: (props: { addressId: string; email: string; isVerified: boolean; isDisabled: boolean }) => ReactNode;
  }>("components/email-intake-settings-actions.tsx", {
    react: {
      useState: (initial: unknown) => {
        const index = cursor++;
        if (!(index in state)) state[index] = initial;
        return [state[index], (value: unknown) => { state[index] = value; }];
      },
      useTransition: () => [false, (callback: () => Promise<void>) => { work = callback(); }],
    },
    "next/navigation": { useRouter: () => ({ refresh() {} }) },
    "@/supabase/functions/_shared/capture-address": {},
    "../lib/email-intake/address": { normalizeEmail },
    "./settings-retry": { SettingsRetry: () => createElement("button", null, "Reload delivery status") },
  });
  return {
    guide: (initialDeliveries: GuideDelivery[] = []) => { cursor = 0; return GuideEmailButton({ initialDeliveries, verifiedEmails: ["buyer@example.test"] }); },
    address: () => { cursor = 0; return VerifiedAddressRowActions({ addressId: "address-1", email: "buyer@example.test", isVerified: false, isDisabled: false }); },
    finish: async () => { await work; },
  };
}

test("guide UI respects sent:false, exposes confirmed failure retry, and never claims inbox delivery", async () => {
  const originalFetch = globalThis.fetch;
  try {
    const harness = actionHarness();
    globalThis.fetch = async () => json({ sent: false, complete: false, recipients: [], deliveries: [{ recipient: "buyer@example.test", state: "failed", updated_at: "now" }] });
    button(harness.guide(), "Email me").onClick!();
    await harness.finish();
    const failed = harness.guide();
    assert.equal(button(failed, "Retry failed").disabled, false);
    assert.doesNotMatch(renderToStaticMarkup(failed), /Guide submitted/);
    globalThis.fetch = async () => json({ sent: true, complete: true, recipients: ["buyer@example.test"], deliveries: [{ recipient: "buyer@example.test", state: "sent", updated_at: "now" }] });
    button(failed, "Retry failed").onClick!();
    await harness.finish();
    const success = harness.guide();
    assert.equal(button(success, "Guide submitted").disabled, true);
    assert.match(renderToStaticMarkup(success), /inbox delivery is not confirmed/);
  } finally { globalThis.fetch = originalFetch; }
});

test("failed guide HTTP response requires a status reload instead of blind resend", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => json({ error: "Reload status" }, 502);
    const harness = actionHarness();
    button(harness.guide(), "Email me").onClick!();
    await harness.finish();
    const failed = harness.guide();
    assert.equal(button(failed, "Email me").disabled, true);
    assert.match(renderToStaticMarkup(failed), /Reload delivery status/);
  } finally { globalThis.fetch = originalFetch; }
});

test("unresolved guide state and malformed acknowledgements never enable blind resend", async () => {
  for (const state of ["sending", "unknown"] as const) {
    const harness = actionHarness();
    const tree = harness.guide([{ recipient: "buyer@example.test", state, updated_at: "now" }]);
    assert.equal(button(tree, "Email me").disabled, true);
    assert.match(renderToStaticMarkup(tree), /Reload delivery status/);
    assert.doesNotMatch(renderToStaticMarkup(tree), /Guide submitted/);
  }
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => json({ sent: true, complete: true, recipients: ["buyer@example.test"], deliveries: [{ recipient: "buyer@example.test", state: "invented" }] });
    const harness = actionHarness();
    button(harness.guide(), "Email me").onClick!();
    await harness.finish();
    const tree = harness.guide();
    assert.equal(button(tree, "Email me").disabled, true);
    assert.match(renderToStaticMarkup(tree), /status was not confirmed/);
  } finally { globalThis.fetch = originalFetch; }
});

test("successful resend and account auto-verification announce destination and accurate next steps", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const status of ["sent", "verified"]) {
      globalThis.fetch = async () => json({ status });
      const harness = actionHarness();
      button(harness.address(), "Resend").onClick!();
      await harness.finish();
      const html = renderToStaticMarkup(harness.address());
      assert.match(html, /role="status"/);
      assert.match(html, /buyer@example.test/);
      if (status === "sent") assert.match(html, /Verification sent.*24 hours/);
      else assert.match(html, /No verification email was needed/);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("guide API returns partial/complete delivery state, never account-wide already-sent success", async () => {
  let fail = false;
  let authenticated = true;
  let addressFailure = false;
  const result = { sent: false, complete: false, recipients: [], deliveries: [{ recipient: "Buyer@example.test", state: "failed", updated_at: "now" }] };
  const { POST } = loadModule<{ POST: () => Promise<Response> }>("app/api/v1/email-intake/settings/guide-email/route.ts", {
    "@/lib/supabase/server": { getSupabaseSession: async () => ({ supabase: intakeClient(addressFailure ? "ei_verified_email_addresses" : undefined), user: authenticated ? user : null }) },
    "@/lib/supabase/service-role": { createSupabaseServiceRoleClient: () => ({ fixture: true }) },
    "@/lib/email-intake/lifecycle-emails": { sendManualGuideEmail: async (_client: unknown, input: { userId: string; emails: string[] }) => {
      assert.equal(input.userId, user.id);
      assert.deepEqual(Array.from(input.emails), [address.email_raw]);
      if (fail) throw new Error("ledger unavailable");
      return result;
    } },
  });
  const partial = await POST();
  assert.equal(partial.status, 200);
  const body = await partial.json();
  assert.equal(body.sent, false);
  assert.equal(body.complete, false);
  assert.equal(body.deliveries[0].state, "failed");
  assert.match(body.message, /need attention/);
  fail = true;
  assert.equal((await POST()).status, 502);
  authenticated = false;
  assert.equal((await POST()).status, 401);
  authenticated = true;
  addressFailure = true;
  assert.equal((await POST()).status, 500);
});

test("verification UI errors never announce successful sending", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => json({ error: "The provider is unavailable." }, 502);
    const harness = actionHarness();
    button(harness.address(), "Resend").onClick!();
    await harness.finish();
    const html = renderToStaticMarkup(harness.address());
    assert.match(html, /provider is unavailable/);
    assert.doesNotMatch(html, /Verification sent/);
  } finally { globalThis.fetch = originalFetch; }
});
