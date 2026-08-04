import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  captureHandleFormatError,
  extractCaptureHandle,
  formatCaptureAddress,
} from "../supabase/functions/_shared/capture-address";
import {
  canProcessForwardingSender,
  isTemporarilyAllowedForwarder,
  TEMPORARY_ALLOWED_FORWARDERS,
} from "../supabase/functions/_shared/temporary-forwarder-allowlist";

test("capture handles enforce the approved lowercase slug format", () => {
  for (const handle of ["ada", "dimitriy", "sales-2", "a1b"]) {
    assert.equal(captureHandleFormatError(handle), null);
  }
  for (const handle of ["ab", "Uppercase", "-leading", "trailing-", "has space", "a".repeat(33)]) {
    assert.match(captureHandleFormatError(handle) ?? "", /3–32 lowercase letters/);
  }
});

test("Postmark recipient parsing accepts suffixed and bare handles case-insensitively", () => {
  assert.equal(extractCaptureHandle("Dimitriy.HI@pmm.zone", "hi"), "dimitriy");
  assert.equal(extractCaptureHandle("dimitriy@inbound.pmm.zone", "hi"), "dimitriy");
  assert.equal(extractCaptureHandle("dimitriy.capture@inbound.pmm.zone", "capture"), "dimitriy");
  assert.equal(extractCaptureHandle("@pmm.zone", "hi"), null);
  assert.equal(formatCaptureAddress("dimitriy", "hi", "pmm.zone"), "dimitriy.hi@pmm.zone");
});

test("reserved-handle rejection has one authoritative database source", async () => {
  const migration = await readFile(
    new URL("../supabase/migrations/20260804140000_email_intake_capture_handles_and_attachment_policy.sql", import.meta.url),
    "utf8",
  );
  const expected = [
    "admin", "support", "hi", "postmaster", "security", "help", "billing", "root",
    "api", "www", "noreply", "mail", "abuse", "webmaster", "info",
  ];
  const seedBlock = migration.match(/insert into public\.ei_reserved_capture_handles[\s\S]*?;\n/)?.[0] ?? "";
  for (const handle of expected) assert.match(seedBlock, new RegExp(`\\('${handle}'\\)`));
  const rpcBlock = migration.match(/create function public\.set_ei_capture_handle[\s\S]*?\n\$\$;/)?.[0] ?? "";
  assert.match(rpcBlock, /from public\.ei_reserved_capture_handles/);
  assert.doesNotMatch(rpcBlock, /'admin'|'support'|'postmaster'/);
});

test("temporary forwarding bypass is limited to the two pending addresses", () => {
  assert.deepEqual([...TEMPORARY_ALLOWED_FORWARDERS], [
    "yasinsky.dv@gmail.com",
    "dmitriy@ctrlprint.se",
  ]);
  assert.equal(isTemporarilyAllowedForwarder("YASINSKY.DV@GMAIL.COM"), true);
  assert.equal(isTemporarilyAllowedForwarder("unknown@example.com"), false);
});

test("temporary forwarding bypass still requires an enabled address owned by the capture account", () => {
  assert.equal(canProcessForwardingSender({
    normalizedEmail: "yasinsky.dv@gmail.com",
    hasEnabledAddress: true,
    isVerified: false,
  }), true);
  assert.equal(canProcessForwardingSender({
    normalizedEmail: "dmitriy@ctrlprint.se",
    hasEnabledAddress: false,
    isVerified: false,
  }), false);
  assert.equal(canProcessForwardingSender({
    normalizedEmail: "unknown@example.com",
    hasEnabledAddress: true,
    isVerified: false,
  }), false);
  assert.equal(canProcessForwardingSender({
    normalizedEmail: "existing-verified@example.com",
    hasEnabledAddress: true,
    isVerified: true,
  }), true);
});
