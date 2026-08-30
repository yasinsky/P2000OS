import assert from "node:assert/strict";
import test from "node:test";
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWTVerifyGetKey,
} from "jose";
import {
  CloudflareAccessError,
  cloudflareAccessConfigFromEnvironment,
  verifyCloudflareAccessHeaders,
  verifyCloudflareAccessJwt,
  verifyCloudflareAccessPrincipalJwt,
  type CloudflareAccessConfig,
} from "../lib/auth/cloudflare-access";
import { validateAccessAtWorkerBoundary } from "../lib/auth/cloudflare-access-boundary";

const config: CloudflareAccessConfig = {
  teamDomain: "https://pmm-test.cloudflareaccess.com",
  policyAudience: "0123456789abcdef0123456789abcdef",
};
const now = new Date("2026-08-30T10:00:00.000Z");
const nowSeconds = Math.floor(now.getTime() / 1_000);

async function signingFixture() {
  const { privateKey, publicKey } = await generateKeyPair("RS256", {
    extractable: true,
  });
  const jwk = await exportJWK(publicKey);
  const keyResolver = createLocalJWKSet({
    keys: [{ ...jwk, kid: "fixture-key", alg: "RS256", use: "sig" }],
  }) as JWTVerifyGetKey;

  async function sign(overrides: {
    issuer?: string;
    audience?: string;
    issuedAt?: number;
    expiresAt?: number;
    subject?: string;
    email?: unknown;
    name?: unknown;
    commonName?: unknown;
    includeExpiry?: boolean;
  } = {}) {
    let token = new SignJWT({
      email: overrides.email === undefined ? "Analyst@Example.com" : overrides.email,
      name: overrides.name === undefined ? "Evidence Analyst" : overrides.name,
      type: "app",
      common_name: overrides.commonName,
    })
      .setProtectedHeader({ alg: "RS256", kid: "fixture-key" })
      .setIssuer(overrides.issuer ?? config.teamDomain)
      .setAudience(overrides.audience ?? config.policyAudience)
      .setSubject(overrides.subject ?? "access-subject-123")
      .setIssuedAt(overrides.issuedAt ?? nowSeconds);
    if (overrides.includeExpiry !== false) {
      token = token.setExpirationTime(overrides.expiresAt ?? nowSeconds + 300);
    }
    return token.sign(privateKey);
  }

  return { keyResolver, sign };
}

function accessErrorCode(error: unknown) {
  return error instanceof CloudflareAccessError ? error.code : null;
}

test("Access configuration normalizes the team issuer and rejects unsafe origins", () => {
  assert.deepEqual(
    cloudflareAccessConfigFromEnvironment({
      TEAM_DOMAIN: "pmm-test.cloudflareaccess.com",
      POLICY_AUD: config.policyAudience,
    }),
    config,
  );
  assert.deepEqual(
    cloudflareAccessConfigFromEnvironment({
      TEAM_DOMAIN: "https://pmm-test.cloudflareaccess.com/",
      POLICY_AUD: config.policyAudience,
    }),
    config,
  );

  for (const teamDomain of [
    "http://pmm-test.cloudflareaccess.com",
    "https://pmm-test.cloudflareaccess.com/other",
    "https://example.com",
    "https://user:pass@pmm-test.cloudflareaccess.com",
  ]) {
    assert.throws(
      () => cloudflareAccessConfigFromEnvironment({
        TEAM_DOMAIN: teamDomain,
        POLICY_AUD: config.policyAudience,
      }),
      (error: unknown) => accessErrorCode(error) === "ACCESS_CONFIG_INVALID",
    );
  }
  assert.throws(
    () => cloudflareAccessConfigFromEnvironment({
      TEAM_DOMAIN: undefined,
      POLICY_AUD: config.policyAudience,
    }),
    (error: unknown) => accessErrorCode(error) === "ACCESS_CONFIG_MISSING",
  );
});

test("valid Access JWT establishes a bounded canonical app identity", async () => {
  const { keyResolver, sign } = await signingFixture();
  const identity = await verifyCloudflareAccessHeaders(
    new Headers({ "Cf-Access-Jwt-Assertion": await sign() }),
    config,
    { keyResolver, currentDate: now },
  );

  assert.deepEqual(identity, {
    kind: "user",
    subject: "access-subject-123",
    verifiedEmail: "analyst@example.com",
    displayName: "Evidence Analyst",
    issuer: config.teamDomain,
    audience: [config.policyAudience],
    issuedAt: "2026-08-30T10:00:00.000Z",
    expiresAt: "2026-08-30T10:05:00.000Z",
  });
  assert.equal("token" in identity, false);
});

test("Access JWT validation rejects missing headers and malformed tokens", async () => {
  const { keyResolver } = await signingFixture();
  await assert.rejects(
    verifyCloudflareAccessHeaders(new Headers(), config, { keyResolver, currentDate: now }),
    (error: unknown) => accessErrorCode(error) === "ACCESS_ASSERTION_MISSING",
  );
  await assert.rejects(
    verifyCloudflareAccessJwt("not-a-jwt", config, { keyResolver, currentDate: now }),
    (error: unknown) => accessErrorCode(error) === "ACCESS_ASSERTION_INVALID",
  );
});

test("Access JWT validation enforces issuer, audience, expiry, and required claims", async () => {
  const { keyResolver, sign } = await signingFixture();
  const cases = [
    [await sign({ issuer: "https://other.cloudflareaccess.com" }), "ACCESS_ASSERTION_INVALID"],
    [await sign({ audience: "fedcba9876543210fedcba9876543210" }), "ACCESS_ASSERTION_INVALID"],
    [await sign({ expiresAt: nowSeconds - 60 }), "ACCESS_ASSERTION_EXPIRED"],
    [await sign({ includeExpiry: false }), "ACCESS_ASSERTION_INVALID"],
    [await sign({ email: "not-an-email" }), "ACCESS_CLAIMS_INVALID"],
  ] as const;

  for (const [token, expectedCode] of cases) {
    await assert.rejects(
      verifyCloudflareAccessJwt(token, config, { keyResolver, currentDate: now }),
      (error: unknown) => accessErrorCode(error) === expectedCode,
    );
  }
});

test("Access JWT validation rejects a token signed by an untrusted key", async () => {
  const trusted = await signingFixture();
  const untrusted = await signingFixture();
  await assert.rejects(
    verifyCloudflareAccessJwt(await untrusted.sign(), config, {
      keyResolver: trusted.keyResolver,
      currentDate: now,
    }),
    (error: unknown) => accessErrorCode(error) === "ACCESS_ASSERTION_INVALID",
  );
});

test("service tokens pass the Worker principal check but cannot become app users", async () => {
  const { keyResolver, sign } = await signingFixture();
  const serviceToken = await sign({
    subject: "",
    email: null,
    name: null,
    commonName: "e367826f93b8d71185e03fe518aff3b4.access",
  });
  const principal = await verifyCloudflareAccessPrincipalJwt(
    serviceToken,
    config,
    { keyResolver, currentDate: now },
  );
  assert.deepEqual(principal, {
    kind: "service",
    serviceTokenId: "e367826f93b8d71185e03fe518aff3b4.access",
    issuer: config.teamDomain,
    audience: [config.policyAudience],
    issuedAt: "2026-08-30T10:00:00.000Z",
    expiresAt: "2026-08-30T10:05:00.000Z",
  });
  await assert.rejects(
    verifyCloudflareAccessJwt(serviceToken, config, {
      keyResolver,
      currentDate: now,
    }),
    (error: unknown) => accessErrorCode(error) === "ACCESS_IDENTITY_REQUIRED",
  );
});

test("Worker boundary allows unconfigured local development only", async () => {
  assert.equal(
    await validateAccessAtWorkerBoundary(
      new Request("http://localhost:3000/email-intake"),
      {},
    ),
    null,
  );

  const deployed = await validateAccessAtWorkerBoundary(
    new Request("https://app.pmm.zone/email-intake"),
    { APP_BASE_URL: "https://app.pmm.zone" },
  );
  assert.equal(deployed?.status, 503);
  assert.equal(deployed?.headers.get("cache-control"), "no-store");
  assert.deepEqual(await deployed?.json(), {
    error: "ACCESS_CONFIGURATION_UNAVAILABLE",
  });
});

test("Worker boundary fails closed and accepts only a valid Access assertion", async () => {
  const { keyResolver, sign } = await signingFixture();
  const environment = {
    APP_BASE_URL: "https://app.pmm.zone",
    POLICY_AUD: config.policyAudience,
    TEAM_DOMAIN: config.teamDomain,
  };

  const missing = await validateAccessAtWorkerBoundary(
    new Request("https://app.pmm.zone/email-intake"),
    environment,
    { keyResolver, currentDate: now },
  );
  assert.equal(missing?.status, 403);
  assert.deepEqual(await missing?.json(), { error: "ACCESS_ASSERTION_REJECTED" });

  const authenticated = await validateAccessAtWorkerBoundary(
    new Request("https://app.pmm.zone/email-intake", {
      headers: { "Cf-Access-Jwt-Assertion": await sign() },
    }),
    environment,
    { keyResolver, currentDate: now },
  );
  assert.equal(authenticated, null);

  const wrongHost = await validateAccessAtWorkerBoundary(
    new Request("https://other.example/email-intake", {
      headers: { "Cf-Access-Jwt-Assertion": await sign() },
    }),
    environment,
    { keyResolver, currentDate: now },
  );
  assert.equal(wrongHost?.status, 503);
});
