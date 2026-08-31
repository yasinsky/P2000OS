import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { resolveEmailIntakeAppBaseUrl } from "../lib/supabase/email-intake";

test("email verification prefers the configured public application origin", () => {
  assert.equal(
    resolveEmailIntakeAppBaseUrl(
      "https://app.pmm.zone/ignored-path",
      "https://preview.example.test/api/v1/email-intake/settings/addresses",
    ),
    "https://app.pmm.zone",
  );
});

test("email verification replaces a localhost deployment value with the request origin", () => {
  assert.equal(
    resolveEmailIntakeAppBaseUrl(
      "http://localhost:3000",
      "https://app.pmm.zone/api/v1/email-intake/settings/addresses",
    ),
    "https://app.pmm.zone",
  );
});

test("email verification keeps localhost for local development", () => {
  assert.equal(
    resolveEmailIntakeAppBaseUrl(undefined, "http://localhost:3000/api/settings"),
    "http://localhost:3000",
  );
});

test("Supabase Auth uses the production site and allowlists the exact magic-link callbacks", async () => {
  const [config, signInForm] = await Promise.all([
    readFile("supabase/config.toml", "utf8"),
    readFile("components/email-intake-sign-in-form.tsx", "utf8"),
  ]);

  assert.match(config, /site_url = "https:\/\/app\.pmm\.zone"/);
  assert.match(
    config,
    /"https:\/\/app\.pmm\.zone\/auth\/callback\?next=\/email-intake\/settings"/,
  );
  assert.match(
    config,
    /"http:\/\/localhost:3000\/auth\/callback\?next=\/email-intake\/settings"/,
  );
  assert.match(
    signInForm,
    /emailRedirectTo: `\$\{window\.location\.origin\}\/auth\/callback\?next=\/email-intake\/settings`/,
  );
});
