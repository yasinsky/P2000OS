import assert from "node:assert/strict";
import test from "node:test";
import {
  identityBridgeEnrollmentDiagnosticResponse,
} from "../app/api/temporary/identity-bridge-enrollment/route";
import {
  CloudflareAccessError,
  type AppServicePrincipal,
  type AppUser,
} from "../lib/auth/cloudflare-access";

const appUser: AppUser = {
  kind: "user",
  issuer: "https://pmm-test.cloudflareaccess.com",
  subject: "access-user-subject-123",
  verifiedEmail: "owner@example.com",
  displayName: "Canonical Owner",
  audience: ["access-audience-that-must-not-be-returned"],
  issuedAt: "2026-08-30T10:00:00.000Z",
  expiresAt: "2026-08-30T10:05:00.000Z",
};

test("enrollment diagnostic returns only the verified enrollment identity", async () => {
  const response = await identityBridgeEnrollmentDiagnosticResponse(
    async () => ({
      ...appUser,
      rawAccessJwt: "header.payload.signature",
      unverifiedEmail: "attacker@example.com",
    }),
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await response.json(), {
    issuer: appUser.issuer,
    subject: appUser.subject,
    verifiedEmail: appUser.verifiedEmail,
  });
});

test("enrollment diagnostic rejects a service principal", async () => {
  const servicePrincipal: AppServicePrincipal = {
    kind: "service",
    serviceTokenId: "e367826f93b8d71185e03fe518aff3b4.access",
    issuer: appUser.issuer,
    audience: appUser.audience,
    issuedAt: appUser.issuedAt,
    expiresAt: appUser.expiresAt,
  };
  const response = await identityBridgeEnrollmentDiagnosticResponse(
    async () => servicePrincipal,
  );

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    error: "INTERACTIVE_USER_REQUIRED",
  });
});

test("enrollment diagnostic preserves requireAppUser service-token rejection", async () => {
  const response = await identityBridgeEnrollmentDiagnosticResponse(
    async () => {
      throw new CloudflareAccessError(
        "ACCESS_IDENTITY_REQUIRED",
        "Sensitive verifier detail that must not be returned",
      );
    },
  );

  assert.equal(response.status, 403);
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.deepEqual(await response.json(), {
    error: "INTERACTIVE_USER_REQUIRED",
  });
});

test("enrollment diagnostic fails closed without leaking unexpected errors", async () => {
  const response = await identityBridgeEnrollmentDiagnosticResponse(
    async () => {
      throw new Error("raw token: header.payload.signature");
    },
  );

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "DIAGNOSTIC_UNAVAILABLE" });
});
