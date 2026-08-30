import { requireAppUser } from "../../../../lib/auth/app-user";
import {
  CloudflareAccessError,
  type CloudflareAccessPrincipal,
} from "../../../../lib/auth/cloudflare-access";
import {
  createCloudflareAccessSupabaseContext,
  SupabaseIdentityBridgeError,
  type SupabaseIdentityBridgeEnvironment,
} from "../../../../lib/auth/supabase-identity-bridge";

export const dynamic = "force-dynamic";

const SMOKE_TEST_RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
} as const;

type RequireVerifiedPrincipal = () => Promise<CloudflareAccessPrincipal>;

type SmokeTestChecks = {
  mappingResolved: true;
  supabaseTokenAccepted: true;
  rlsReadAuthorized: true;
};

type RunSmokeTest = (
  principal: CloudflareAccessPrincipal,
) => Promise<SmokeTestChecks>;

type SmokeTestOptions = {
  environment?: SupabaseIdentityBridgeEnvironment;
  fetch?: typeof fetch;
  currentDate?: Date;
  randomUUID?: () => string;
};

export type IdentityBridgeSmokeTestErrorCode =
  | "RLS_READ_FAILED"
  | "OWNER_PROFILE_NOT_VISIBLE";

export class IdentityBridgeSmokeTestError extends Error {
  constructor(
    readonly code: IdentityBridgeSmokeTestErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "IdentityBridgeSmokeTestError";
  }
}

/**
 * TEMPORARY: Delete this route directory and
 * tests/identity-bridge-smoke-test.test.ts after the controlled bridge test.
 *
 * This performs one bounded SELECT against an auth.uid()-scoped profile row.
 * It never returns the row, mapped owner ID, bearer JWT, or credentials.
 */
export async function runIdentityBridgeReadOnlySmokeTest(
  principal: CloudflareAccessPrincipal,
  options: SmokeTestOptions = {},
): Promise<SmokeTestChecks> {
  const context = await createCloudflareAccessSupabaseContext(
    principal,
    options,
  );
  const { data, error } = await context.supabase
    .from("ei_profiles")
    .select("id")
    .eq("id", context.supabaseUserId)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new IdentityBridgeSmokeTestError(
      "RLS_READ_FAILED",
      "The identity bridge could not complete its read-only RLS check",
      { cause: error },
    );
  }

  if (!isRecord(data) || data.id !== context.supabaseUserId) {
    throw new IdentityBridgeSmokeTestError(
      "OWNER_PROFILE_NOT_VISIBLE",
      "The mapped owner profile was not visible through RLS",
    );
  }

  return {
    mappingResolved: true,
    supabaseTokenAccepted: true,
    rlsReadAuthorized: true,
  };
}

export async function identityBridgeSmokeTestResponse(
  requireVerifiedPrincipal: RequireVerifiedPrincipal,
  runSmokeTest: RunSmokeTest = runIdentityBridgeReadOnlySmokeTest,
): Promise<Response> {
  try {
    const principal = await requireVerifiedPrincipal();
    if (principal.kind !== "user") {
      return errorResponse(403, "INTERACTIVE_USER_REQUIRED");
    }

    const checks = await runSmokeTest(principal);
    return Response.json(
      {
        ok: true,
        checks: {
          interactiveUserVerified: true,
          ...checks,
        },
      },
      { headers: SMOKE_TEST_RESPONSE_HEADERS },
    );
  } catch (error) {
    if (error instanceof CloudflareAccessError) {
      return accessErrorResponse(error);
    }
    if (error instanceof SupabaseIdentityBridgeError) {
      return bridgeErrorResponse(error);
    }
    if (error instanceof IdentityBridgeSmokeTestError) {
      return errorResponse(503, "BRIDGE_SMOKE_TEST_FAILED");
    }
    return errorResponse(500, "SMOKE_TEST_UNAVAILABLE");
  }
}

export async function GET(): Promise<Response> {
  return identityBridgeSmokeTestResponse(requireAppUser);
}

function accessErrorResponse(error: CloudflareAccessError): Response {
  if (
    error.code === "ACCESS_CONFIG_MISSING" ||
    error.code === "ACCESS_CONFIG_INVALID"
  ) {
    return errorResponse(503, "AUTHENTICATION_UNAVAILABLE");
  }
  if (error.code === "ACCESS_ASSERTION_MISSING") {
    return errorResponse(401, "AUTHENTICATION_REQUIRED");
  }
  if (error.code === "ACCESS_IDENTITY_REQUIRED") {
    return errorResponse(403, "INTERACTIVE_USER_REQUIRED");
  }
  return errorResponse(403, "AUTHENTICATION_REJECTED");
}

function bridgeErrorResponse(error: SupabaseIdentityBridgeError): Response {
  if (error.code === "BRIDGE_DISABLED") {
    return errorResponse(503, "BRIDGE_DISABLED");
  }
  if (error.code === "INTERACTIVE_IDENTITY_REQUIRED") {
    return errorResponse(403, "INTERACTIVE_USER_REQUIRED");
  }
  if (
    error.code === "ACCESS_IDENTITY_INVALID" ||
    error.code === "IDENTITY_NOT_ENROLLED"
  ) {
    return errorResponse(403, "BRIDGE_IDENTITY_REJECTED");
  }
  if (error.code === "ACCESS_ASSERTION_EXPIRING") {
    return errorResponse(401, "AUTHENTICATION_REQUIRED");
  }
  return errorResponse(503, "BRIDGE_UNAVAILABLE");
}

function errorResponse(
  status: 401 | 403 | 500 | 503,
  code: string,
): Response {
  return Response.json(
    { error: code },
    { status, headers: SMOKE_TEST_RESPONSE_HEADERS },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
