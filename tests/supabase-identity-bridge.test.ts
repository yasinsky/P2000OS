import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import {
  exportJWK,
  generateKeyPair,
  jwtVerify,
  type JWK,
} from "jose";
import type {
  AppServicePrincipal,
  AppUser,
} from "../lib/auth/cloudflare-access";
import {
  createCloudflareAccessSupabaseContext,
  emailIntakeAccessBridgeEnabled,
  SupabaseIdentityBridgeError,
  type SupabaseIdentityBridgeEnvironment,
} from "../lib/auth/supabase-identity-bridge";

const now = new Date("2026-08-30T10:00:00.000Z");
const nowSeconds = Math.floor(now.getTime() / 1_000);
const ownerId = "9b320dcc-df9d-4fc7-9ff6-9e74fd6599ca";
const issuer = "https://pmm-test.cloudflareaccess.com";

const appUser: AppUser = {
  kind: "user",
  subject: "access-user-subject-123",
  verifiedEmail: "owner@example.com",
  displayName: "Canonical Owner",
  issuer,
  audience: ["access-audience"],
  issuedAt: new Date(nowSeconds * 1_000).toISOString(),
  expiresAt: new Date((nowSeconds + 90) * 1_000).toISOString(),
};

function bridgeErrorCode(error: unknown) {
  return error instanceof SupabaseIdentityBridgeError ? error.code : null;
}

async function bridgeEnvironment(
  overrides: SupabaseIdentityBridgeEnvironment = {},
) {
  const { privateKey, publicKey } = await generateKeyPair("ES256", {
    extractable: true,
  });
  const privateJwk: JWK = {
    ...(await exportJWK(privateKey)),
    alg: "ES256",
    kid: "bridge-test-key",
    use: "sig",
  };
  return {
    environment: {
      EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED: "true",
      NEXT_PUBLIC_SUPABASE_URL: "https://project-ref.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_bridge_test",
      SUPABASE_BRIDGE_SECRET_KEY: "sb_secret_bridge_resolver_test",
      SUPABASE_BRIDGE_SIGNING_JWK: JSON.stringify(privateJwk),
      SUPABASE_BRIDGE_JWT_TTL_SECONDS: "120",
      ...overrides,
    },
    publicKey,
  };
}

function resolverFetch(
  resolverResponse: string | null,
  onDataRequest?: (request: { url: URL; headers: Headers }) => void,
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
      assert.equal(headers.get("apikey"), "sb_secret_bridge_resolver_test");
      assert.equal(
        headers.get("authorization"),
        "Bearer sb_secret_bridge_resolver_test",
      );
      assert.deepEqual(JSON.parse(String(init?.body)), {
        p_issuer: issuer,
        p_subject: appUser.subject,
      });
      return new Response(JSON.stringify(resolverResponse), {
        headers: { "content-type": "application/json" },
        status: 200,
      });
    }

    onDataRequest?.({ url, headers });
    return new Response("[]", {
      headers: { "content-type": "application/json" },
      status: 200,
    });
  };
}

test("bridge rollout flag is disabled by default and requires exact opt-in", () => {
  assert.equal(emailIntakeAccessBridgeEnabled({}), false);
  assert.equal(
    emailIntakeAccessBridgeEnabled({
      EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED: "false",
    }),
    false,
  );
  assert.equal(
    emailIntakeAccessBridgeEnabled({
      EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED: "TRUE",
    }),
    false,
  );
  assert.equal(
    emailIntakeAccessBridgeEnabled({
      EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED: "true",
    }),
    true,
  );
});

test("disabled bridge fails before reading credentials or making requests", async () => {
  let fetched = false;
  await assert.rejects(
    createCloudflareAccessSupabaseContext(appUser, {
      environment: {},
      fetch: async () => {
        fetched = true;
        return new Response();
      },
      currentDate: now,
    }),
    (error: unknown) => bridgeErrorCode(error) === "BRIDGE_DISABLED",
  );
  assert.equal(fetched, false);
});

test("service-token principals can never receive an interactive Supabase identity", async () => {
  const servicePrincipal: AppServicePrincipal = {
    kind: "service",
    serviceTokenId: "service-token-id.access",
    issuer,
    audience: ["access-audience"],
    issuedAt: appUser.issuedAt,
    expiresAt: appUser.expiresAt,
  };
  let fetched = false;
  await assert.rejects(
    createCloudflareAccessSupabaseContext(servicePrincipal, {
      environment: { EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED: "true" },
      fetch: async () => {
        fetched = true;
        return new Response();
      },
      currentDate: now,
    }),
    (error: unknown) =>
      bridgeErrorCode(error) === "INTERACTIVE_IDENTITY_REQUIRED",
  );
  assert.equal(fetched, false);
});

test("bridge accepts only normalized Cloudflare Access issuers", async () => {
  const { environment } = await bridgeEnvironment();
  await assert.rejects(
    createCloudflareAccessSupabaseContext(
      { ...appUser, issuer: "https://attacker.example" },
      { environment, currentDate: now },
    ),
    (error: unknown) => bridgeErrorCode(error) === "ACCESS_IDENTITY_INVALID",
  );
});

test("bridge rejects legacy API keys instead of accepting anon/service-role JWTs", async () => {
  const { environment } = await bridgeEnvironment({
    SUPABASE_PUBLISHABLE_KEY: "eyJhbGciOiJIUzI1NiJ9.legacy.anon",
  });
  await assert.rejects(
    createCloudflareAccessSupabaseContext(appUser, {
      environment,
      currentDate: now,
    }),
    (error: unknown) => bridgeErrorCode(error) === "BRIDGE_CONFIG_INVALID",
  );

  const validPublic = await bridgeEnvironment({
    SUPABASE_BRIDGE_SECRET_KEY: "eyJhbGciOiJIUzI1NiJ9.legacy.service-role",
  });
  await assert.rejects(
    createCloudflareAccessSupabaseContext(appUser, {
      environment: validPublic.environment,
      fetch: resolverFetch(ownerId),
      currentDate: now,
    }),
    (error: unknown) => bridgeErrorCode(error) === "MAPPING_RESOLUTION_FAILED",
  );
});

test("mapped user receives a short-lived ES256 RLS token while the secret stays resolver-only", async () => {
  const { environment, publicKey } = await bridgeEnvironment();
  let dataAuthorization: string | null = null;
  const context = await createCloudflareAccessSupabaseContext(appUser, {
    environment,
    fetch: resolverFetch(ownerId, ({ url, headers }) => {
      assert.equal(url.pathname, "/rest/v1/ei_profiles");
      assert.equal(headers.get("apikey"), "sb_publishable_bridge_test");
      assert.notEqual(headers.get("apikey"), environment.SUPABASE_BRIDGE_SECRET_KEY);
      dataAuthorization = headers.get("authorization");
    }),
    currentDate: now,
    randomUUID: () => "00000000-0000-4000-8000-000000000001",
  });

  assert.equal(context.supabaseUserId, ownerId);
  assert.equal(context.principal, appUser);
  const { error } = await context.supabase.from("ei_profiles").select("id");
  assert.equal(error, null);
  assert.match(dataAuthorization ?? "", /^Bearer /);

  const bearer = (dataAuthorization ?? "").replace(/^Bearer /, "");
  const { payload, protectedHeader } = await jwtVerify(bearer, publicKey, {
    algorithms: ["ES256"],
    audience: "authenticated",
    issuer: "https://project-ref.supabase.co/auth/v1",
    currentDate: now,
  });
  assert.deepEqual(protectedHeader, {
    alg: "ES256",
    kid: "bridge-test-key",
    typ: "JWT",
  });
  assert.equal(payload.sub, ownerId);
  assert.equal(payload.role, "authenticated");
  assert.equal(payload.iat, nowSeconds);
  assert.equal(payload.nbf, nowSeconds - 5);
  assert.equal(payload.exp, nowSeconds + 90);
  assert.equal(payload.jti, "00000000-0000-4000-8000-000000000001");
  assert.equal("email" in payload, false);
  assert.equal("session_id" in payload, false);
});

test("missing, deleted, invalid, or unavailable mappings fail closed", async () => {
  const { environment } = await bridgeEnvironment();
  await assert.rejects(
    createCloudflareAccessSupabaseContext(appUser, {
      environment,
      fetch: resolverFetch(null),
      currentDate: now,
    }),
    (error: unknown) => bridgeErrorCode(error) === "IDENTITY_NOT_ENROLLED",
  );

  await assert.rejects(
    createCloudflareAccessSupabaseContext(appUser, {
      environment,
      fetch: resolverFetch("not-a-user-uuid"),
      currentDate: now,
    }),
    (error: unknown) => bridgeErrorCode(error) === "MAPPING_RESOLUTION_FAILED",
  );

  const unavailableFetch: typeof fetch = async () => new Response(
    JSON.stringify({
      code: "42501",
      details: null,
      hint: null,
      message: "permission denied",
    }),
    { headers: { "content-type": "application/json" }, status: 403 },
  );
  await assert.rejects(
    createCloudflareAccessSupabaseContext(appUser, {
      environment,
      fetch: unavailableFetch,
      currentDate: now,
    }),
    (error: unknown) => bridgeErrorCode(error) === "MAPPING_RESOLUTION_FAILED",
  );
});

test("migration and source enforce one-to-one mapping and resolver-only elevation", async () => {
  const [migration, bridgeSource, resolverSource] = await Promise.all([
    readFile(
      new URL(
        "../supabase/migrations/20260830120000_cloudflare_access_identity_bridge.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL("../lib/auth/supabase-identity-bridge.ts", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../lib/auth/supabase-identity-resolver.ts", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(migration, /create table private\.cloudflare_access_supabase_identities/);
  assert.match(migration, /primary key \(access_issuer, access_subject\)/);
  assert.match(migration, /unique \(supabase_user_id\)/);
  assert.match(migration, /references auth\.users \(id\) on delete cascade/);
  assert.match(migration, /inner join auth\.users as owner/);
  assert.match(migration, /security definer/);
  assert.match(migration, /set search_path = ''/);
  assert.match(
    migration,
    /revoke all on function public\.resolve_cloudflare_access_owner\(text, text\)[\s\S]*from public, anon, authenticated/,
  );
  assert.match(
    migration,
    /grant execute on function public\.resolve_cloudflare_access_owner\(text, text\)[\s\S]*to service_role/,
  );
  assert.doesNotMatch(migration, /insert into private\.cloudflare_access_supabase_identities/);
  assert.doesNotMatch(migration, /\bemail\b\s*[=,)]/i);

  assert.doesNotMatch(bridgeSource, /SUPABASE_BRIDGE_SECRET_KEY/);
  assert.match(resolverSource, /SUPABASE_BRIDGE_SECRET_KEY/);
  assert.match(resolverSource, /\.rpc\(\s*"resolve_cloudflare_access_owner"/);
  assert.doesNotMatch(resolverSource, /\.from\(/);
  assert.doesNotMatch(resolverSource, /auth\.admin/);
  for (const source of [bridgeSource, resolverSource]) {
    assert.doesNotMatch(source, /NEXT_PUBLIC_SUPABASE_ANON_KEY/);
    assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY/);
  }

  const libDirectory = new URL("../lib/", import.meta.url);
  const libFiles = (await readdir(libDirectory, { recursive: true }))
    .filter((path) => path.endsWith(".ts"));
  const elevatedCredentialReaders: string[] = [];
  for (const path of libFiles) {
    if ((await readFile(new URL(path, libDirectory), "utf8"))
      .includes("SUPABASE_BRIDGE_SECRET_KEY")) {
      elevatedCredentialReaders.push(path);
    }
  }
  assert.deepEqual(elevatedCredentialReaders, [
    "auth/supabase-identity-resolver.ts",
  ]);
});
