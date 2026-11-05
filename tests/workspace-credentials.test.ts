import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { decryptSecret, encryptSecret } from "../lib/credentials/crypto";
import { CREDENTIAL_CATEGORIES, clientCategories, credentialGuide } from "../lib/credentials/catalog";
import { CredentialInputError, checkKeyShape, deleteCredential, listCredentials, readCredential, saveCredential, setCredentialStatus } from "../lib/credentials/store";
import { verifyKey } from "../lib/credentials/verify";

const MASTER = "m".repeat(40);
const OPENAI_KEY = "sk-" + "a".repeat(30);

test("encryption round-trips and is bound to workspace and provider", async () => {
  const sealed = await encryptSecret(MASTER, "friend", "openai", OPENAI_KEY);
  assert.notEqual(sealed.ciphertext, OPENAI_KEY);
  assert.equal(await decryptSecret(MASTER, "friend", "openai", sealed), OPENAI_KEY);
  await assert.rejects(decryptSecret(MASTER, "admin", "openai", sealed));
  await assert.rejects(decryptSecret(MASTER, "friend", "anthropic", sealed));
  await assert.rejects(decryptSecret("x".repeat(40), "friend", "openai", sealed));
  await assert.rejects(encryptSecret("short", "friend", "openai", OPENAI_KEY), /32 characters/);
  const again = await encryptSecret(MASTER, "friend", "openai", OPENAI_KEY);
  assert.notEqual(again.ciphertext, sealed.ciphertext, "a fresh IV per save");
});

test("every provider in the guide has a working example shape and wrong shapes are refused", () => {
  const providers = CREDENTIAL_CATEGORIES.flatMap((category) => category.providers);
  assert.equal(new Set(providers.map((guide) => guide.provider)).size, providers.length);
  assert.throws(() => checkKeyShape("nope", "x"), CredentialInputError);
  assert.throws(() => checkKeyShape("openai", "has space sk-aaaaaaaaaaaaaaaaaaaaaaaa"), /without spaces/);
  assert.throws(() => checkKeyShape("anthropic", OPENAI_KEY), /Anthropic/);
  assert.doesNotThrow(() => checkKeyShape("openai", OPENAI_KEY));
  assert.doesNotThrow(() => checkKeyShape("anthropic", "sk-ant-" + "b".repeat(30)));
  assert.doesNotThrow(() => checkKeyShape("tavily", "tvly-" + "c".repeat(20)));
  assert.ok(credentialGuide("google"));
});

test("the store keeps keys encrypted, per database, and only exposes the last four", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    assert.deepEqual(await listCredentials(db), [], "no table yet means nothing connected");
    for (const sql of (await readFile("drizzle/0042_workspace_credentials.sql", "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
    await saveCredential(db, MASTER, "friend", "openai", OPENAI_KEY);
    const raw = await db.prepare("SELECT * FROM workspace_credentials").first<Record<string, string>>();
    assert.ok(raw && !JSON.stringify(raw).includes(OPENAI_KEY), "plaintext is never stored");
    const [listed] = await listCredentials(db);
    assert.deepEqual({ provider: listed.provider, last4: listed.last4, status: listed.status }, { provider: "openai", last4: OPENAI_KEY.slice(-4), status: "unchecked" });
    assert.ok(!("ciphertext" in listed));
    assert.equal(await readCredential(db, MASTER, "friend", "openai"), OPENAI_KEY);
    await assert.rejects(readCredential(db, MASTER, "admin", "openai"));
    await setCredentialStatus(db, "openai", "valid");
    assert.equal((await listCredentials(db))[0].status, "valid");
    await saveCredential(db, MASTER, "friend", "openai", "sk-" + "z".repeat(30));
    assert.equal((await listCredentials(db))[0].status, "unchecked", "replacing a key resets its check");
    await deleteCredential(db, "openai");
    assert.deepEqual(await listCredentials(db), []);
    assert.equal(await readCredential(db, MASTER, "friend", "openai"), null);
  } finally { await mf.dispose(); }
});

test("verification maps provider answers without throwing", async () => {
  const answer = (status: number) => (async () => new Response("{}", { status })) as typeof fetch;
  assert.equal(await verifyKey("openai", OPENAI_KEY, answer(200)), "valid");
  assert.equal(await verifyKey("openai", OPENAI_KEY, answer(401)), "invalid");
  assert.equal(await verifyKey("tavily", "tvly-x", answer(500)), "unreachable");
  assert.equal(await verifyKey("google", "AIza", (async () => { throw new Error("offline"); }) as typeof fetch), "unreachable");
});

test("guides handed to the browser are plain data with no RegExp", () => {
  const plain = clientCategories();
  const walk = (value: unknown): void => {
    assert.ok(!(value instanceof RegExp), "a RegExp cannot be passed to a client component");
    if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(plain);
  assert.deepEqual(JSON.parse(JSON.stringify(plain)), plain);
});
