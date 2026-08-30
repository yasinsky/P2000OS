import assert from "node:assert/strict";
import test from "node:test";
import {
  exportJWK,
  generateKeyPair,
  jwtVerify,
  type JWK,
} from "jose";
import {
  identityBridgeSmokeTestResponse,
  IdentityBridgeSmokeTestError,
  runIdentityBridgeReadOnlySmokeTest,
} from "../app/api/temporary/identity-bridge-smoke-test/route";
import {
  CloudflareAccessError,
  type AppServicePrincipal,
  type AppUser,
} from "../lib/auth/cloudflare-access";
import {
  SupabaseIdentityBridgeError,
  type SupabaseIdentityBridgeEnvironment,
} from "../lib/auth/supabase-identity-bridge";

const now = new Date("2026-08-30T10:00:00.000Z");
const ownerId = "9b320dcc-df9d-4fc7-9ff6-9e74fd6599ca";
const issuer = "https://pmm-test.cloudflareaccess.com";

const appUser: AppUser = {
  kind: "user",
  subject: "access-user-subject-123",
  verifiedEmail: "owner@example.com",
  displayName: "Canonical Owner",
  issuer,
  audience: ["access-audience-that-must-not-be-returned"],
  issuedAt: now.toISOString(),
  expiresAt: new Date(now.getTime() + 90_000).toISOString(),
};

async function smokeEnvironment(): Promise<{
  environment: SupabaseIdentityBridgeEnvironment;
  publicKey: CryptoKey;
}> {
  const { privateKey, publicKey } = await generateKeyPair("ES256", {
    extractable: true,
  });
  const privateJwk: JWK = {
    ...(await exportJWK(privateKey)),
    alg: "ES256",
    kid: "bridge-smoke-test-key",
    use: "sig",
  };
  return {
    environment: {
      EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED: "true",
      NEXT_PUBLIC_SUPABASE_URL: "https://project-ref.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_bridge_smoke_test",
      SUPABASE_BRIDGE_SECRET_KEY: "sb_secret_bridge_smoke_resolver_test",
      SUPABASE_BRIDGE_SIGNING_JWK: JSON.stringify(privateJwk),
      SUPABASE_BRIDGE_JWT_TTL_SECONDS: "120",
    },
    publicKey,
  };
}

function smokeFetch(
  profileResponse: Response = Response.json({ id: ownerId }),
  onBearer?: (bearer: string) => void,
): typeof fetch {
  return async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    const headers = new Headers(init?.headers);

    if (url.pathname === "/rest/v1/rpc/resolve_cloudflare_access_owner") {
      assert.equal(headers.get("apikey"), "sb_secret_bridge_smoke_resolver_test");
      assert.equal(
        headers.get("authorization"),
        "Bearer sb_secret_bridge_smoke_resolver_test",
      );
      assert.deepEqual(JSON.parse(String(init?.body)), {
        p_issuer: issuer,
        p_subject: appUser.subject,
      });
      return Response.json(ownerId);
    }

    if (url.pathname === "/rest/v1/ei_profiles") {
      assert.equal(headers.get("apikey"), "sb_publishable_bridge_smoke_test");
      assert.equal(url.searchParams.get("select"), "id");
      assert.equal(url.searchParams.get("id"), `eq.${ownerId}`);
      assert.equal(url.searchParams.get("limit"), "1");
      const bearer = headers.get("authorization") ?? "";
      assert.match(bearer, /^Bearer /);
      onBearer?.(bearer.replace(/^Bearer /, ""));
      return profileResponse;
    }

    throw new Error(`Unexpected smoke-test request: ${url.pathname}`);
  };
}

test("read-only smoke test resolves, signs, and completes the bounded RLS read", async () => {
  const { environment, publicKey } = await smokeEnvironment();
  let bearer = "";
  const checks = await runIdentityBridgeReadOnlySmokeTest(appUser, {
    environment,
    fetch: smokeFetch(undefined, (value) => {
      bearer = value;
    }),
    currentDate: now,
    randomUUID: () => "00000000-0000-4000-8000-000000000001",
  });

  assert.deepEqual(checks, {
    mappingResolved: true,
    supabaseTokenAccepted: true,
    rlsReadAuthorized: true,
  });
  const { payload } = await jwtVerify(bearer, publicKey, {
    algorithms: ["ES256"],
    audience: "authenticated",
    issuer: "https://project-ref.supabase.co/auth/v1",
    currentDate: now,
  });
  assert.equal(payload.sub, ownerId);
  assert.equal(payload.role, "authenticated");
  assert.equal("email" in payload, false);
  assert.equal("session_id" in payload, false);
});

test("smoke endpoint returns only fixed verification booleans", async () => {
  const response = await identityBridgeSmokeTestResponse(
    async () => ({
      ...appUser,
      rawAccessJwt: "header.payload.signature",
      unverifiedEmail: "attacker@example.com",
    }),
    async () => ({
      mappingResolved: true,
      supabaseTokenAccepted: true,
      rlsReadAuthorized: true,
    }),
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await response.json(), {
    ok: true,
    checks: {
      interactiveUserVerified: true,
      mappingResolved: true,
      supabaseTokenAccepted: true,
      rlsReadAuthorized: true,
    },
  });
});

test("smoke endpoint rejects service principals before running the bridge", async () => {
  const servicePrincipal: AppServicePrincipal = {
    kind: "service",
    serviceTokenId: "e367826f93b8d71185e03fe518aff3b4.access",
    issuer: appUser.issuer,
    audience: appUser.audience,
    issuedAt: appUser.issuedAt,
    expiresAt: appUser.expiresAt,
  };
  let ranSmokeTest = false;
  const response = await identityBridgeSmokeTestResponse(
    async () => servicePrincipal,
    async () => {
      ranSmokeTest = true;
      return {
        mappingResolved: true,
        supabaseTokenAccepted: true,
        rlsReadAuthorized: true,
      };
    },
  );

  assert.equal(ranSmokeTest, false);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    error: "INTERACTIVE_USER_REQUIRED",
  });
});

test("smoke endpoint remains unavailable while the bridge flag is false", async () => {
  const response = await identityBridgeSmokeTestResponse(
    async () => appUser,
    async () => {
      throw new SupabaseIdentityBridgeError(
        "BRIDGE_DISABLED",
        "Sensitive configuration detail",
      );
    },
  );

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "BRIDGE_DISABLED" });
});

test("smoke endpoint preserves verified-user authentication failures", async () => {
  const response = await identityBridgeSmokeTestResponse(async () => {
    throw new CloudflareAccessError(
      "ACCESS_IDENTITY_REQUIRED",
      "Sensitive verifier detail",
    );
  });

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    error: "INTERACTIVE_USER_REQUIRED",
  });
});

test("RLS failures and unexpected failures are returned without raw details", async () => {
  const { environment } = await smokeEnvironment();
  await assert.rejects(
    runIdentityBridgeReadOnlySmokeTest(appUser, {
      environment,
      fetch: smokeFetch(Response.json(
        {
          code: "PGRST301",
          message: "raw signing or policy detail",
        },
        { status: 401 },
      )),
      currentDate: now,
    }),
    (error: unknown) =>
      error instanceof IdentityBridgeSmokeTestError &&
      error.code === "RLS_READ_FAILED",
  );

  const response = await identityBridgeSmokeTestResponse(
    async () => appUser,
    async () => {
      throw new Error("JWT header.payload.signature and database detail");
    },
  );
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "SMOKE_TEST_UNAVAILABLE" });
});
