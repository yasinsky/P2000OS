import { requireAppUser } from "../../../../lib/auth/app-user";
import {
  CloudflareAccessError,
  type CloudflareAccessPrincipal,
} from "../../../../lib/auth/cloudflare-access";

export const dynamic = "force-dynamic";

const DIAGNOSTIC_RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
} as const;

type RequireVerifiedPrincipal = () => Promise<CloudflareAccessPrincipal>;

/**
 * TEMPORARY: Delete this route directory and
 * tests/identity-bridge-enrollment-diagnostic.test.ts after enrollment.
 */
export async function identityBridgeEnrollmentDiagnosticResponse(
  requireVerifiedPrincipal: RequireVerifiedPrincipal,
): Promise<Response> {
  try {
    const principal = await requireVerifiedPrincipal();
    if (principal.kind !== "user") {
      return errorResponse(403, "INTERACTIVE_USER_REQUIRED");
    }

    return Response.json(
      {
        issuer: principal.issuer,
        subject: principal.subject,
        verifiedEmail: principal.verifiedEmail,
      },
      { headers: DIAGNOSTIC_RESPONSE_HEADERS },
    );
  } catch (error) {
    if (!(error instanceof CloudflareAccessError)) {
      return errorResponse(500, "DIAGNOSTIC_UNAVAILABLE");
    }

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
}

export async function GET(): Promise<Response> {
  return identityBridgeEnrollmentDiagnosticResponse(requireAppUser);
}

function errorResponse(
  status: 401 | 403 | 500 | 503,
  code: string,
): Response {
  return Response.json(
    { error: code },
    { status, headers: DIAGNOSTIC_RESPONSE_HEADERS },
  );
}
