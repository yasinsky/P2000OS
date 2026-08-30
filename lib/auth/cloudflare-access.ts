import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTVerifyGetKey,
} from "jose";

export const CLOUDFLARE_ACCESS_JWT_HEADER = "cf-access-jwt-assertion";
export const CLOUDFLARE_ACCESS_ALGORITHM = "RS256";

const MAX_ASSERTION_BYTES = 16_384;
const JWKS_PATH = "/cdn-cgi/access/certs";
const remoteJwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export type CloudflareAccessConfig = {
  /** Normalized Access issuer origin, for example https://team.cloudflareaccess.com. */
  teamDomain: string;
  /** Access application audience tag. */
  policyAudience: string;
};

export type AppUser = {
  kind: "user";
  /** Stable subject asserted by the configured Access issuer. */
  subject: string;
  /** Email authenticated and signed by Cloudflare Access. */
  verifiedEmail: string;
  displayName: string;
  issuer: string;
  audience: string[];
  issuedAt: string;
  expiresAt: string;
};

export type AppServicePrincipal = {
  kind: "service";
  /** Access service-token Client ID (`common_name` claim). */
  serviceTokenId: string;
  issuer: string;
  audience: string[];
  issuedAt: string;
  expiresAt: string;
};

export type CloudflareAccessPrincipal = AppUser | AppServicePrincipal;

export type CloudflareAccessErrorCode =
  | "ACCESS_CONFIG_MISSING"
  | "ACCESS_CONFIG_INVALID"
  | "ACCESS_ASSERTION_MISSING"
  | "ACCESS_ASSERTION_INVALID"
  | "ACCESS_ASSERTION_EXPIRED"
  | "ACCESS_CLAIMS_INVALID"
  | "ACCESS_IDENTITY_REQUIRED";

export class CloudflareAccessError extends Error {
  constructor(
    readonly code: CloudflareAccessErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "CloudflareAccessError";
  }
}

export function cloudflareAccessConfigFromEnvironment(
  environment: Pick<NodeJS.ProcessEnv, "TEAM_DOMAIN" | "POLICY_AUD">,
): CloudflareAccessConfig {
  const rawTeamDomain = environment.TEAM_DOMAIN?.trim();
  const policyAudience = environment.POLICY_AUD?.trim();
  if (!rawTeamDomain || !policyAudience) {
    throw new CloudflareAccessError(
      "ACCESS_CONFIG_MISSING",
      "TEAM_DOMAIN and POLICY_AUD are both required",
    );
  }

  let teamDomainUrl: URL;
  try {
    teamDomainUrl = new URL(
      rawTeamDomain.includes("://") ? rawTeamDomain : `https://${rawTeamDomain}`,
    );
  } catch (cause) {
    throw new CloudflareAccessError(
      "ACCESS_CONFIG_INVALID",
      "TEAM_DOMAIN must be a valid HTTPS Cloudflare Access team origin",
      { cause },
    );
  }

  if (
    teamDomainUrl.protocol !== "https:" ||
    teamDomainUrl.username ||
    teamDomainUrl.password ||
    teamDomainUrl.port ||
    (teamDomainUrl.pathname !== "/" && teamDomainUrl.pathname !== "") ||
    teamDomainUrl.search ||
    teamDomainUrl.hash ||
    !teamDomainUrl.hostname.endsWith(".cloudflareaccess.com")
  ) {
    throw new CloudflareAccessError(
      "ACCESS_CONFIG_INVALID",
      "TEAM_DOMAIN must be an HTTPS origin under cloudflareaccess.com",
    );
  }

  if (
    policyAudience.length < 16 ||
    policyAudience.length > 256 ||
    !/^[A-Za-z0-9_-]+$/.test(policyAudience)
  ) {
    throw new CloudflareAccessError(
      "ACCESS_CONFIG_INVALID",
      "POLICY_AUD is not a valid Access application audience tag",
    );
  }

  return {
    teamDomain: teamDomainUrl.origin,
    policyAudience,
  };
}

export async function verifyCloudflareAccessHeaders(
  headers: Headers,
  config: CloudflareAccessConfig,
  options: { keyResolver?: JWTVerifyGetKey; currentDate?: Date } = {},
): Promise<AppUser> {
  const assertion = headers.get(CLOUDFLARE_ACCESS_JWT_HEADER)?.trim();
  if (!assertion) {
    throw new CloudflareAccessError(
      "ACCESS_ASSERTION_MISSING",
      "Cloudflare Access assertion is required",
    );
  }
  return verifyCloudflareAccessJwt(assertion, config, options);
}

export async function verifyCloudflareAccessJwt(
  assertion: string,
  config: CloudflareAccessConfig,
  options: { keyResolver?: JWTVerifyGetKey; currentDate?: Date } = {},
): Promise<AppUser> {
  const principal = await verifyCloudflareAccessPrincipalJwt(
    assertion,
    config,
    options,
  );
  if (principal.kind !== "user") {
    throw new CloudflareAccessError(
      "ACCESS_IDENTITY_REQUIRED",
      "An identity-authenticated Access assertion is required",
    );
  }
  return principal;
}

export async function verifyCloudflareAccessPrincipalHeaders(
  headers: Headers,
  config: CloudflareAccessConfig,
  options: { keyResolver?: JWTVerifyGetKey; currentDate?: Date } = {},
): Promise<CloudflareAccessPrincipal> {
  const assertion = headers.get(CLOUDFLARE_ACCESS_JWT_HEADER)?.trim();
  if (!assertion) {
    throw new CloudflareAccessError(
      "ACCESS_ASSERTION_MISSING",
      "Cloudflare Access assertion is required",
    );
  }
  return verifyCloudflareAccessPrincipalJwt(assertion, config, options);
}

export async function verifyCloudflareAccessPrincipalJwt(
  assertion: string,
  config: CloudflareAccessConfig,
  options: { keyResolver?: JWTVerifyGetKey; currentDate?: Date } = {},
): Promise<CloudflareAccessPrincipal> {
  if (
    assertion.length > MAX_ASSERTION_BYTES ||
    assertion.split(".").length !== 3
  ) {
    throw new CloudflareAccessError(
      "ACCESS_ASSERTION_INVALID",
      "Cloudflare Access assertion is malformed",
    );
  }

  const normalizedConfig = cloudflareAccessConfigFromEnvironment({
    TEAM_DOMAIN: config.teamDomain,
    POLICY_AUD: config.policyAudience,
  });
  const resolver = options.keyResolver ?? remoteJwksFor(normalizedConfig.teamDomain);
  try {
    const { payload, protectedHeader } = await jwtVerify(assertion, resolver, {
      algorithms: [CLOUDFLARE_ACCESS_ALGORITHM],
      issuer: normalizedConfig.teamDomain,
      audience: normalizedConfig.policyAudience,
      requiredClaims: ["iss", "aud", "sub", "type", "iat", "exp"],
      clockTolerance: 5,
      currentDate: options.currentDate,
    });

    if (protectedHeader.alg !== CLOUDFLARE_ACCESS_ALGORITHM) {
      throw new CloudflareAccessError(
        "ACCESS_ASSERTION_INVALID",
        "Cloudflare Access assertion uses an unsupported algorithm",
      );
    }

    const issuedAt = numericDateClaim(payload.iat);
    const expiresAt = numericDateClaim(payload.exp);
    if (
      payload.type !== "app" ||
      issuedAt === null ||
      expiresAt === null
    ) {
      throw new CloudflareAccessError(
        "ACCESS_CLAIMS_INVALID",
        "Cloudflare Access assertion is missing required application claims",
      );
    }
    if (expiresAt <= issuedAt) {
      throw new CloudflareAccessError(
        "ACCESS_CLAIMS_INVALID",
        "Cloudflare Access assertion expiry must follow issue time",
      );
    }

    const name = boundedClaim(payload.name, 1, 300);
    const audience = (Array.isArray(payload.aud) ? payload.aud : [payload.aud])
      .filter((value): value is string => typeof value === "string" && value.length > 0);
    if (audience.length === 0) {
      throw new CloudflareAccessError(
        "ACCESS_CLAIMS_INVALID",
        "Cloudflare Access assertion has no valid audience claim",
      );
    }
    const temporalClaims = {
      issuer: normalizedConfig.teamDomain,
      audience,
      issuedAt: new Date(issuedAt * 1_000).toISOString(),
      expiresAt: new Date(expiresAt * 1_000).toISOString(),
    };

    const email = validEmailClaim(payload.email);
    if (email) {
      const subject = boundedClaim(payload.sub, 1, 512);
      if (!subject) {
        throw new CloudflareAccessError(
          "ACCESS_CLAIMS_INVALID",
          "Identity-authenticated Access assertion has no stable subject",
        );
      }
      return {
        kind: "user",
        subject,
        verifiedEmail: email,
        displayName: name ?? email,
        ...temporalClaims,
      };
    }

    const serviceTokenId = boundedClaim(payload.common_name, 20, 512);
    if (payload.sub === "" && serviceTokenId?.endsWith(".access")) {
      return {
        kind: "service",
        serviceTokenId,
        ...temporalClaims,
      };
    }
    throw new CloudflareAccessError(
      "ACCESS_CLAIMS_INVALID",
      "Access assertion is neither a valid user nor service principal",
    );
  } catch (error) {
    if (error instanceof CloudflareAccessError) throw error;
    const joseCode = error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "";
    if (joseCode === "ERR_JWT_EXPIRED") {
      throw new CloudflareAccessError(
        "ACCESS_ASSERTION_EXPIRED",
        "Cloudflare Access assertion has expired",
        { cause: error },
      );
    }
    throw new CloudflareAccessError(
      "ACCESS_ASSERTION_INVALID",
      "Cloudflare Access assertion failed cryptographic or claim validation",
      { cause: error },
    );
  }
}

function remoteJwksFor(teamDomain: string) {
  const certsUrl = new URL(JWKS_PATH, `${teamDomain}/`).toString();
  const cached = remoteJwks.get(certsUrl);
  if (cached) return cached;

  // TEAM_DOMAIN is validated configuration, not request input. Bound the map
  // anyway so accidental multi-tenant configuration cannot grow isolate state.
  if (remoteJwks.size >= 8) remoteJwks.clear();
  const resolver = createRemoteJWKSet(new URL(certsUrl), {
    timeoutDuration: 5_000,
    cooldownDuration: 30_000,
    cacheMaxAge: 10 * 60_000,
  });
  remoteJwks.set(certsUrl, resolver);
  return resolver;
}

function boundedClaim(
  value: unknown,
  minimumLength: number,
  maximumLength: number,
): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (
    normalized.length < minimumLength ||
    normalized.length > maximumLength ||
    /[\u0000-\u001f\u007f]/.test(normalized)
  ) return null;
  return normalized;
}

function validEmailClaim(value: unknown): string | null {
  const email = boundedClaim(value, 3, 320)?.toLowerCase() ?? null;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function numericDateClaim(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}
