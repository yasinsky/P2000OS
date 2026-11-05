import type { JWTVerifyGetKey } from "jose";
import {
  CloudflareAccessError,
  cloudflareAccessConfigFromEnvironment,
  verifyCloudflareAccessPrincipalHeaders,
  type CloudflareAccessPrincipal,
} from "./cloudflare-access";

export type CloudflareAccessBoundaryEnvironment = {
  APP_BASE_URL?: string;
  POLICY_AUD?: string;
  TEAM_DOMAIN?: string;
};

export type AccessBoundaryResult =
  | { failure: Response; principal?: undefined }
  | { failure: null; /** Null for an unauthenticated local development request. */ principal: CloudflareAccessPrincipal | null };

/**
 * Returns the verified principal, or a fail-closed response. The only exception is an
 * explicitly local request with neither Access binding configured, which keeps local
 * development usable (principal null).
 */
export async function authenticateAtWorkerBoundary(
  request: Request,
  environment: CloudflareAccessBoundaryEnvironment,
  options: { keyResolver?: JWTVerifyGetKey; currentDate?: Date } = {},
): Promise<AccessBoundaryResult> {
  const hasTeamDomain = Boolean(environment.TEAM_DOMAIN?.trim());
  const hasPolicyAudience = Boolean(environment.POLICY_AUD?.trim());
  const requestHostname = new URL(request.url).hostname;
  const configuredHostname = appHostname(environment.APP_BASE_URL);
  const isLocalRequest = requestHostname === "localhost" ||
    requestHostname === "127.0.0.1" ||
    requestHostname === "::1";

  if (!hasTeamDomain && !hasPolicyAudience && isLocalRequest) return { failure: null, principal: null };
  if (
    !hasTeamDomain ||
    !hasPolicyAudience ||
    (configuredHostname && requestHostname !== configuredHostname)
  ) {
    return { failure: accessErrorResponse(503, "ACCESS_CONFIGURATION_UNAVAILABLE") };
  }

  try {
    const config = cloudflareAccessConfigFromEnvironment({
      TEAM_DOMAIN: environment.TEAM_DOMAIN,
      POLICY_AUD: environment.POLICY_AUD,
    });
    const principal = await verifyCloudflareAccessPrincipalHeaders(request.headers, config, options);
    return { failure: null, principal };
  } catch (error) {
    const configurationError = error instanceof CloudflareAccessError &&
      (error.code === "ACCESS_CONFIG_MISSING" || error.code === "ACCESS_CONFIG_INVALID");
    return {
      failure: accessErrorResponse(
        configurationError ? 503 : 403,
        configurationError
          ? "ACCESS_CONFIGURATION_UNAVAILABLE"
          : "ACCESS_ASSERTION_REJECTED",
      ),
    };
  }
}

/** Returns null when the request is authenticated, otherwise a fail-closed response. */
export async function validateAccessAtWorkerBoundary(
  request: Request,
  environment: CloudflareAccessBoundaryEnvironment,
  options: { keyResolver?: JWTVerifyGetKey; currentDate?: Date } = {},
): Promise<Response | null> {
  return (await authenticateAtWorkerBoundary(request, environment, options)).failure;
}

function accessErrorResponse(status: 403 | 503, code: string): Response {
  return Response.json(
    { error: code },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

function appHostname(baseUrl: string | undefined): string | null {
  if (!baseUrl) return null;
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return null;
  }
}
