import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { ACTIONS, EDIT_VIEW, companyOptions, draftBlocks, readSelections } from "../lib/slack/blocks";
import { handleSlackWebhook, isSlackWebhookPath, slackConfig, type SlackEnv } from "../lib/slack/handler";
import type { IntakeDeps } from "../lib/slack/intake";
import type { SlackIssue } from "../lib/slack/issues";
import { extractUrls } from "../lib/slack/links";
import {
  claimEvent, createDraft, createLinkCode, getDraft, linkUser, linkedEmail, listLinks, moveDraft, peekLinkCode, readBotToken, redeemLinkCode,
  saveInstallation, unlinkUser,
} from "../lib/slack/store";
import { readState, signSlackRequest, signState, verifySlackSignature } from "../lib/slack/verify";
import type { FileDraft } from "../lib/dataset-files";

const SIGNING = "s".repeat(32);
const MASTER = "m".repeat(40);
const TEAM = "T0001";
const USER = "U0001";
const CHANNEL = "D0001";
const NOW = Date.parse("2026-11-14T10:00:00Z");

async function database() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await mf.getD1Database("DB") as unknown as D1Database;
  for (const statement of (await readFile("drizzle/0045_slack_connector.sql", "utf8")).split("--> statement-breakpoint")) await db.prepare(statement).run();
  return { db, dispose: () => mf.dispose() };
}

type Block = {
  block_id?: string; text?: { text: string };
  accessory?: { initial_option?: { value: string }; initial_options?: { value: string }[] };
  elements?: { action_id?: string; value?: string; url?: string }[];
};
type PostBody = { text: string; channel?: string; ts?: string; thread_ts?: string; blocks: Block[]; view?: { private_metadata: string } };

const draft = (overrides: Partial<FileDraft> = {}): FileDraft => ({
  name: "acme.md", type: "md", date: "2026-11-01", pages: 1, title: "Acme pricing", markdown: "# Acme pricing\n\nAcme raised prices.",
  sourceHtml: null, sender: null, companyId: "acme", confidence: 0.75, labels: ["Pricing"], ...overrides,
});

test("only Slack's own signature, on a fresh request, is accepted", async () => {
  const body = '{"type":"event_callback"}';
  const timestamp = Math.floor(NOW / 1000);
  const headers = (signature: string, at = timestamp) => new Headers({ "x-slack-request-timestamp": String(at), "x-slack-signature": signature });
  const signature = await signSlackRequest(SIGNING, timestamp, body);
  assert.equal(await verifySlackSignature(SIGNING, headers(signature), body, NOW), true);
  assert.equal(await verifySlackSignature(SIGNING, headers(signature), `${body} `, NOW), false, "a changed body");
  assert.equal(await verifySlackSignature("other-secret", headers(signature), body, NOW), false, "another secret");
  assert.equal(await verifySlackSignature(SIGNING, headers(signature), body, NOW + 6 * 60_000), false, "a replay after five minutes");
  assert.equal(await verifySlackSignature(undefined, headers(signature), body, NOW), false, "no secret configured");
  assert.equal(await verifySlackSignature(SIGNING, new Headers(), body, NOW), false, "no headers");
});

test("the install state is bound to the person who started it and expires", async () => {
  const state = await signState(MASTER, "me@example.com", NOW);
  assert.deepEqual(await readState(MASTER, state, NOW + 60_000), { email: "me@example.com" });
  assert.equal(await readState(MASTER, state, NOW + 11 * 60_000), null);
  assert.equal(await readState("x".repeat(40), state, NOW), null);
  assert.equal(await readState(MASTER, `${state.split(".")[0]}.deadbeef`, NOW), null);
});

test("the confirmation message starts from what was recognised and reads back what the person chose", () => {
  const companies = [{ id: "acme", name: "Acme", websiteUrl: null }, { id: "beta", name: "Beta", websiteUrl: null }];
  const blocks = draftBlocks("d1", draft({ duplicate: { id: "e1", title: "Old <file>", kind: "exact" } }), companies) as Block[];
  const company = blocks.find((block) => block.block_id === ACTIONS.company)!;
  assert.equal(company.accessory!.initial_option!.value, "acme");
  const labels = blocks.find((block) => block.block_id === ACTIONS.labels)!;
  assert.deepEqual(labels.accessory!.initial_options!.map((entry) => entry.value), ["Pricing"]);
  assert.ok(JSON.stringify(blocks).includes("Old &lt;file&gt;"), "titles cannot inject Slack markup");
  assert.deepEqual(blocks.at(-1)!.elements!.map((element) => element.action_id), [ACTIONS.add, ACTIONS.edit, ACTIONS.dismiss]);

  const unrecognised = draftBlocks("d1", draft({ companyId: null }), companies) as Block[];
  assert.equal(unrecognised.find((block) => block.block_id === ACTIONS.company)!.accessory!.initial_option, undefined);

  const many = Array.from({ length: 150 }, (_, index) => ({ id: `c${index}`, name: `Company ${String(index).padStart(3, "0")}`, websiteUrl: null }));
  const options = companyOptions(many, "c149");
  assert.equal(options.length, 100);
  assert.ok(options.some((entry) => entry.value === "c149"), "the recognised company is never cut off");

  const chosen = { [ACTIONS.company]: { [ACTIONS.company]: { selected_option: { value: "beta" } } }, [ACTIONS.labels]: { [ACTIONS.labels]: { selected_options: [{ value: "Product" }] } } };
  assert.deepEqual(readSelections(chosen, draft()), { companyId: "beta", labels: ["Product"] });
  assert.deepEqual(readSelections(undefined, draft()), { companyId: "acme", labels: ["Pricing"] });
});

test("installations, links, codes, events and drafts", async () => {
  const { db, dispose } = await database();
  try {
    await saveInstallation(db, MASTER, { teamId: TEAM, teamName: "Acme HQ", botUserId: "B1", botToken: "xoxb-secret", installedByEmail: "me@example.com" });
    assert.equal(await readBotToken(db, MASTER, TEAM), "xoxb-secret");
    const stored = await db.prepare("SELECT ciphertext FROM slack_installations").first<{ ciphertext: string }>();
    assert.ok(!stored!.ciphertext.includes("xoxb"), "the bot token is stored encrypted");
    await assert.rejects(readBotToken(db, "x".repeat(40), TEAM), "another master key cannot read it");

    const code = await createLinkCode(db, TEAM, USER, new Date(NOW));
    assert.deepEqual(await peekLinkCode(db, code, new Date(NOW)), { teamId: TEAM, teamName: "Acme HQ", slackUserId: USER });
    assert.equal(await linkedEmail(db, TEAM, USER), null, "looking at a code links nothing");
    assert.equal(await redeemLinkCode(db, code, "Friend@Example.com", new Date(NOW + 16 * 60_000)), null, "expired");
    assert.ok(await redeemLinkCode(db, code, "Friend@Example.com", new Date(NOW)));
    assert.equal(await redeemLinkCode(db, code, "other@example.com", new Date(NOW)), null, "a code works once");
    assert.equal(await linkedEmail(db, TEAM, USER), "friend@example.com");
    assert.equal((await listLinks(db, "friend@example.com")).length, 1);
    await unlinkUser(db, TEAM, USER, "other@example.com");
    assert.equal(await linkedEmail(db, TEAM, USER), "friend@example.com", "nobody can remove someone else's link");
    await unlinkUser(db, TEAM, USER, "friend@example.com");
    assert.equal(await linkedEmail(db, TEAM, USER), null);

    assert.equal(await claimEvent(db, "Ev1"), true);
    assert.equal(await claimEvent(db, "Ev1"), false, "a redelivered event is handled once");

    const id = await createDraft(db, { teamId: TEAM, channelId: CHANNEL, slackUserId: USER, draft: draft() });
    assert.equal(await getDraft(db, id, "U-someone-else"), null, "a draft is only visible to the Slack user it was made for");
    assert.equal(await moveDraft(db, id, "pending", "confirming"), true);
    assert.equal(await moveDraft(db, id, "pending", "confirming"), false, "a second click cannot claim it again");
  } finally {
    await dispose();
  }
});

interface Harness {
  db: D1Database;
  posts: { method: string; body: PostBody }[];
  downloads: string[];
  confirmed: Record<string, unknown>[];
  issues: SlackIssue[];
  send(path: string, body: string, contentType?: string, sign?: boolean): Promise<Response>;
  event(event: Record<string, unknown>, eventId?: string): Promise<Response>;
  action(actionId: string, value: string, state?: unknown): Promise<Response>;
  dispose(): Promise<void>;
}

async function harness(options: { confirm?: IntakeDeps["confirm"]; attach?: IntakeDeps["attachToDiscovery"]; file?: string; acquireLink?: IntakeDeps["acquireLink"]; deadlineMs?: number } = {}): Promise<Harness> {
  const { db, dispose } = await database();
  await saveInstallation(db, MASTER, { teamId: TEAM, teamName: "Acme HQ", botUserId: "B1", botToken: "xoxb-secret", installedByEmail: "me@example.com" });
  const env = { DB: db, SLACK_SIGNING_SECRET: SIGNING, SLACK_CLIENT_ID: "id", SLACK_CLIENT_SECRET: "secret", CREDENTIALS_MASTER_KEY: MASTER, APP_BASE_URL: "https://app.example" } as unknown as SlackEnv;
  const posts: Harness["posts"] = [];
  const downloads: string[] = [];
  const confirmed: Record<string, unknown>[] = [];
  const issues: SlackIssue[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    if (url.startsWith("https://files.slack.com/")) {
      downloads.push(url);
      return new Response(options.file ?? "# Acme pricing\n\nAcme raised its prices for the Pro plan this week.", { headers: { "content-type": "text/markdown" } });
    }
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer xoxb-secret");
    posts.push({ method: url.split("/").pop()!, body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true, ts: `ts-${posts.length}` });
  };
  const deps: IntakeDeps = {
    listCompanies: async () => [{ id: "acme", name: "Acme", websiteUrl: "https://acme.example" }, { id: "beta", name: "Beta", websiteUrl: null }],
    recordIssue: async (issue) => { issues.push(issue); },
    acquireLink: options.acquireLink ?? (async (url) => ({ title: "Acme pricing page", finalUrl: url, text: "Acme raised its prices for the Pro plan.", transport: "direct" })),
    duplicateKeys: async () => [],
    storeOriginal: async () => null,
    classifyRelease: async () => ({ status: "new" }),
    confirm: options.confirm ?? (async (input) => { confirmed.push(input); return { evidenceId: "ev-1", status: "added" }; }),
    ...(options.attach ? { attachToDiscovery: options.attach } : {}),
  };
  const send: Harness["send"] = async (path, body, contentType = "application/json", sign = true) => {
    const pending: Promise<unknown>[] = [];
    const timestamp = Math.floor(NOW / 1000);
    const response = await handleSlackWebhook(new Request(`https://app.example${path}`, {
      method: "POST", body,
      headers: { "content-type": contentType, "x-slack-request-timestamp": String(timestamp), "x-slack-signature": sign ? await signSlackRequest(SIGNING, timestamp, body) : "v0=bad" },
    }), env, (promise) => { pending.push(promise); }, { fetcher, deps, now: () => NOW, deadlineMs: options.deadlineMs });
    await Promise.all(pending);
    return response;
  };
  let events = 0;
  return {
    db, posts, downloads, confirmed, issues, send, dispose,
    event: (event, eventId = `Ev${events += 1}`) => send("/api/slack/events", JSON.stringify({ type: "event_callback", team_id: TEAM, event_id: eventId, event: { type: "message", channel_type: "im", user: USER, channel: CHANNEL, ts: "100.1", ...event } })),
    action: (actionId, value, state) => send("/api/slack/interactions", new URLSearchParams({
      payload: JSON.stringify({ type: "block_actions", trigger_id: "trig", user: { id: USER, team_id: TEAM }, team: { id: TEAM }, channel: { id: CHANNEL }, actions: [{ action_id: actionId, value }], ...(state ? { state: { values: state } } : {}) }),
    }).toString(), "application/x-www-form-urlencoded"),
  };
}

const mdFile = { id: "F1", name: "acme-pricing.md", size: 70, url_private_download: "https://files.slack.com/files-pri/T0001-F1/download/acme-pricing.md" };
const draftIdOf = (post: Harness["posts"][number]) => post.body.blocks.at(-1)!.elements![0].value as string;

test("only the two webhook paths skip sign-in, and an unsigned request changes nothing", async () => {
  assert.equal(isSlackWebhookPath("/api/slack/events"), true);
  assert.equal(isSlackWebhookPath("/api/slack/interactions"), true);
  assert.equal(isSlackWebhookPath("/api/slack/events/extra"), false);
  assert.equal(isSlackWebhookPath("/api/v1/settings/slack/link"), false);
  assert.equal(slackConfig({ DB: {} as D1Database, SLACK_SIGNING_SECRET: SIGNING } as SlackEnv), null, "all secrets are required");

  const h = await harness();
  try {
    const body = JSON.stringify({ type: "event_callback", team_id: TEAM, event_id: "EvX", event: { type: "message", channel_type: "im", user: USER, channel: CHANNEL, files: [mdFile] } });
    assert.equal((await h.send("/api/slack/events", body, "application/json", false)).status, 401);
    assert.equal(h.posts.length, 0);
    assert.equal(await claimEvent(h.db, "EvX"), true, "the unsigned event was never recorded");

    const challenge = await h.send("/api/slack/events", JSON.stringify({ type: "url_verification", challenge: "abc123" }));
    assert.equal(await challenge.text(), "abc123");
  } finally {
    await h.dispose();
  }
});

test("a Slack user nobody has linked gets a one-time link, not access", async () => {
  const h = await harness();
  try {
    assert.equal((await h.event({ subtype: "file_share", files: [mdFile] })).status, 200);
    assert.equal(h.downloads.length, 0, "the file is not read for an unknown person");
    assert.equal(h.posts.length, 1);
    const url = new URL(h.posts[0].body.blocks[1].elements![0].url!);
    assert.equal(`${url.origin}${url.pathname}`, "https://app.example/settings");
    assert.ok(await redeemLinkCode(h.db, url.searchParams.get("link")!, "me@example.com", new Date(NOW)));
    assert.equal(await linkedEmail(h.db, TEAM, USER), "me@example.com");
  } finally {
    await h.dispose();
  }
});

test("a file is read, confirmed with the person's choices, and added exactly once", async () => {
  const h = await harness();
  try {
    await linkUser(h.db, TEAM, USER, "me@example.com");
    await h.event({ subtype: "file_share", files: [mdFile] }, "EvA");
    await h.event({ subtype: "file_share", files: [mdFile] }, "EvA");
    assert.equal(h.downloads.length, 1, "Slack's redelivery of the same event is ignored");
    assert.equal(h.posts.length, 1);
    const message = h.posts[0];
    assert.equal(message.body.thread_ts, "100.1");
    assert.equal(message.body.blocks.find((block) => block.block_id === ACTIONS.company)!.accessory!.initial_option!.value, "acme");
    assert.equal(h.confirmed.length, 0, "nothing is added before the person confirms");

    const id = draftIdOf(message);
    const state = { [ACTIONS.company]: { [ACTIONS.company]: { selected_option: { value: "beta" } } }, [ACTIONS.labels]: { [ACTIONS.labels]: { selected_options: [{ value: "Pricing" }, { value: "Product" }] } } };
    await Promise.all([h.action(ACTIONS.add, id, state), h.action(ACTIONS.add, id, state)]);
    assert.equal(h.confirmed.length, 1, "two clicks add one file");
    assert.equal(h.confirmed[0].companyId, "beta");
    assert.deepEqual(h.confirmed[0].labels, ["Pricing", "Product"]);
    assert.equal((h.confirmed[0].file as { name: string }).name, "acme-pricing.md");
    const update = h.posts.find((post) => post.method === "chat.update")!;
    assert.equal(update.body.ts, "ts-1");
    assert.ok(update.body.blocks[0].text!.text.includes("Added to your Dataset"));
    assert.equal((await getDraft(h.db, id, USER))!.evidenceId, "ev-1");

    await h.action(ACTIONS.dismiss, id);
    assert.equal((await getDraft(h.db, id, USER))!.state, "added", "an added file cannot be dismissed afterwards");
  } finally {
    await h.dispose();
  }
});

test("files that cannot be added say why, and a message without a file explains what to send", async () => {
  const h = await harness({ confirm: async () => { throw Object.assign(new Error("Resolve 1 contradiction before adding this file."), { code: "RESOLUTION_REQUIRED", status: 409 }); } });
  try {
    await linkUser(h.db, TEAM, USER, "me@example.com");
    await h.event({ text: "hello" });
    assert.ok(h.posts[0].body.text.includes(".eml, .pdf, .pptx or .md"));

    await h.event({ subtype: "file_share", files: [{ ...mdFile, name: "notes.docx", url_private_download: "https://files.slack.com/x/notes.docx" }] });
    assert.ok(h.posts[1].body.text.includes("Only .eml, .pdf, .pptx and .md"));
    await h.event({ subtype: "file_share", files: [{ ...mdFile, name: "big.pdf", size: 9 * 1024 * 1024 }] });
    assert.ok(h.posts[2].body.text.includes("larger than 8 MB"));
    assert.equal(h.downloads.length, 0, "unsupported and oversized files are never downloaded");

    await h.event({ subtype: "file_share", files: [{ ...mdFile, url_private_download: "https://evil.example/file.md" }] });
    assert.ok(h.posts[3].body.text.includes("could not download"), "only Slack's file host is contacted");

    await h.event({ bot_id: "B1", files: [mdFile] });
    await h.event({ subtype: "message_changed" });
    await h.event({ channel_type: "channel", files: [mdFile] });
    assert.equal(h.posts.length, 4, "bot messages, edits and channel messages are ignored");

    await h.event({ subtype: "file_share", files: [mdFile] });
    const id = draftIdOf(h.posts[4]);
    await h.action(ACTIONS.add, id, { [ACTIONS.company]: { [ACTIONS.company]: { selected_option: null } } });
    assert.ok(h.posts.at(-1)!.body.text.includes("Choose a company first"));
    assert.equal((await getDraft(h.db, id, USER))!.state, "pending");

    await h.action(ACTIONS.add, id, { [ACTIONS.company]: { [ACTIONS.company]: { selected_option: { value: "acme" } } } });
    assert.ok(h.posts.at(-1)!.body.text.includes("contradicts statements"));
    assert.equal((await getDraft(h.db, id, USER))!.state, "pending", "a refused confirmation can be retried");

    await h.action(ACTIONS.dismiss, id);
    assert.equal((await getDraft(h.db, id, USER))!.state, "dismissed");
  } finally {
    await h.dispose();
  }
});

test("Edit details changes the title and date of a pending draft", async () => {
  const h = await harness();
  try {
    await linkUser(h.db, TEAM, USER, "me@example.com");
    await h.event({ subtype: "file_share", files: [mdFile] });
    const id = draftIdOf(h.posts[0]);
    await h.action(ACTIONS.edit, id);
    const view = h.posts.find((post) => post.method === "views.open")!;
    assert.equal(view.body.view!.private_metadata, id);

    const submit = (title: string) => h.send("/api/slack/interactions", new URLSearchParams({
      payload: JSON.stringify({ type: "view_submission", user: { id: USER, team_id: TEAM }, team: { id: TEAM }, view: { callback_id: EDIT_VIEW, private_metadata: id, state: { values: { title: { value: { value: title } }, date: { value: { selected_date: "2026-10-01" } } } } } }),
    }).toString(), "application/x-www-form-urlencoded");
    assert.equal(((await (await submit("  ")).json()) as { response_action: string }).response_action, "errors");
    await submit("Acme price change");
    const stored = await getDraft(h.db, id, USER);
    assert.equal(stored!.draft.title, "Acme price change");
    assert.equal(stored!.draft.date, "2026-10-01");
    assert.equal(h.posts.at(-1)!.method, "chat.update");
    assert.equal(h.posts.at(-1)!.body.channel, CHANNEL);
  } finally {
    await h.dispose();
  }
});

test("pasted links are found in Slack's markup, Slack's own hosts are left out", () => {
  assert.deepEqual(
    extractUrls("see <https://acme.example/pricing?a=1&amp;b=2|their pricing> and <https://acme.example/pricing?a=1&amp;b=2> <https://files.slack.com/x> <mailto:a@b.c|a@b.c> <https://beta.example>"),
    ["https://acme.example/pricing?a=1&b=2", "https://beta.example/"],
  );
  assert.deepEqual(extractUrls(undefined), []);
});

test("a pasted link becomes a draft that is confirmed with its source address", async () => {
  const h = await harness();
  try {
    await linkUser(h.db, TEAM, USER, "me@example.com");
    await h.event({ text: "look <https://acme.example/pricing|this>" });
    assert.equal(h.posts.length, 1);
    const id = draftIdOf(h.posts[0]);
    assert.equal(h.posts[0].body.blocks.find((block) => block.block_id === ACTIONS.company)!.accessory!.initial_option!.value, "acme");
    await h.action(ACTIONS.add, id);
    assert.equal(h.confirmed.length, 1);
    const payload = h.confirmed[0] as { content: string; fields: { sourceUrl: string }; file: { type: string } };
    assert.equal(payload.fields.sourceUrl, "https://acme.example/pricing");
    assert.equal(payload.file.type, "md");
    assert.ok(payload.content.includes("Source: https://acme.example/pricing"));
    assert.equal(h.issues.length, 0);
  } finally {
    await h.dispose();
  }
});

test("failed processes are written down; a person's own mistakes are not", async () => {
  const codes = ["SOURCE_FETCH_FAILED", "ROBOTS_BLOCKED"];
  const h = await harness({ acquireLink: async () => { throw Object.assign(new Error("x"), { code: codes.shift() }); } });
  try {
    await linkUser(h.db, TEAM, USER, "me@example.com");
    await h.event({ text: "<https://down.example/a>" });
    assert.ok(h.posts[0].body.text.includes("did not load"));
    assert.deepEqual(h.issues.map((issue) => [issue.stage, issue.code, issue.subject]), [["link_capture", "SOURCE_FETCH_FAILED", "down.example"]]);
    await h.event({ text: "<https://closed.example/a>" });
    assert.ok(h.posts[1].body.text.includes("does not allow automated reading"));
    assert.equal(h.issues.length, 1, "a robots refusal is the site's choice, not a malfunction");

    await h.event({ subtype: "file_share", files: [{ ...mdFile, url_private_download: "https://evil.example/file.md" }] });
    assert.equal(h.issues.at(-1)!.stage, "file_download");
    await h.event({ subtype: "file_share", files: [{ ...mdFile, name: "notes.docx" }] });
    assert.equal(h.issues.length, 2, "an unsupported file type is not recorded");
  } finally {
    await h.dispose();
  }
});

test("work that outlives the background limit is recorded and the person is told", async () => {
  const h = await harness({ deadlineMs: 20, acquireLink: () => new Promise(() => {}) });
  try {
    await linkUser(h.db, TEAM, USER, "me@example.com");
    await h.event({ text: "<https://slow.example/a>" });
    assert.ok(h.posts[0].body.text.includes("took too long"));
    assert.deepEqual(h.issues.map((issue) => [issue.stage, issue.code]), [["timeout", "INTAKE_TIMED_OUT"]]);
  } finally {
    await h.dispose();
  }
});

test("a file added for a company with a download waiting says it counted, and a failing match never blocks the add", async () => {
  const attached: Array<{ companyId: string; evidenceId: string }> = [];
  const h = await harness({ attach: async (input) => { attached.push({ companyId: input.companyId, evidenceId: input.evidenceId }); return "Counted for the Acme download “State of reporting”."; } });
  try {
    await linkUser(h.db, TEAM, USER, "me@example.com");
    await h.event({ subtype: "file_share", files: [mdFile] });
    const id = draftIdOf(h.posts[0]);
    await h.action(ACTIONS.add, id, { [ACTIONS.company]: { [ACTIONS.company]: { selected_option: { value: "acme" } } } });
    assert.deepEqual(attached, [{ companyId: "acme", evidenceId: "ev-1" }]);
    const update = h.posts.find((post) => post.method === "chat.update")!;
    assert.ok(update.body.blocks[0].text!.text.includes("Counted for the Acme download"));
  } finally {
    await h.dispose();
  }
  const failing = await harness({ attach: async () => { throw new Error("boom"); } });
  try {
    await linkUser(failing.db, TEAM, USER, "me@example.com");
    await failing.event({ subtype: "file_share", files: [mdFile] });
    await failing.action(ACTIONS.add, draftIdOf(failing.posts[0]), { [ACTIONS.company]: { [ACTIONS.company]: { selected_option: { value: "acme" } } } });
    const update = failing.posts.find((post) => post.method === "chat.update")!;
    assert.ok(update.body.blocks[0].text!.text.includes("Added to your Dataset"));
  } finally {
    await failing.dispose();
  }
});
