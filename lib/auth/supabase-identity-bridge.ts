import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { importJWK, SignJWT, type JWK } from "jose";
import type { CloudflareAccessPrincipal } from "./cloudflare-access";
import {
  resolveSupabaseOwnerForAccessIdentity,
  SupabaseIdentityResolverError,
  type SupabaseIdentityResolverEnvironment,
} from "./supabase-identity-resolver";

const DEFAULT_TOKEN_TTL_SECONDS = 120;
const MIN_TOKEN_TTL_SECONDS = 30;
const MAX_TOKEN_TTL_SECONDS = 300;
const MIN_ACCESS_LIFETIME_SECONDS = 10;

export type SupabaseIdentityBridgeErrorCode =
  | "BRIDGE_DISABLED"
  | "BRIDGE_CONFIG_INVALID"
  | "INTERACTIVE_IDENTITY_REQUIRED"
  | "ACCESS_IDENTITY_INVALID"
  | "ACCESS_ASSERTION_EXPIRING"
  | "MAPPING_RESOLUTION_FAILED"
  | "IDENTITY_NOT_ENROLLED";

export class SupabaseIdentityBridgeError extends Error {
  constructor(
    readonly code: SupabaseIdentityBridgeErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "SupabaseIdentityBridgeError";
  }
}

export type CloudflareAccessSupabaseContext = {
  principal: Extract<CloudflareAccessPrincipal, { kind: "user" }>;
  supabaseUserId: string;
  /** Request-scoped client whose bearer JWT has role=authenticated and is RLS-scoped by auth.uid(). */
  supabase: SupabaseClient;
};

type BridgeOptions = {
  environment?: SupabaseIdentityBridgeEnvironment;
  fetch?: typeof fetch;
  currentDate?: Date;
  randomUUID?: () => string;
};

export type SupabaseIdentityBridgeEnvironment = SupabaseIdentityResolverEnvironment & {
  EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED?: string;
  SUPABASE_BRIDGE_SIGNING_JWK?: string;
  SUPABASE_BRIDGE_JWT_TTL_SECONDS?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
};

type BridgeConfig = {
  supabaseUrl: string;
  publishableKey: string;
  signingJwk: JWK & {
    alg: "ES256";
    crv: "P-256";
    d: string;
    kid: string;
    kty: "EC";
    x: string;
    y: string;
  };
  tokenTtlSeconds: number;
};

export function emailIntakeAccessBridgeEnabled(
  environment: SupabaseIdentityBridgeEnvironment = process.env,
): boolean {
  return environment.EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED?.trim() === "true";
}

/**
 * Exchanges an already-verified interactive Access principal for a
 * request-scoped Supabase client. It is intentionally not wired into any
 * production route while EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED is false.
 */
export async function createCloudflareAccessSupabaseContext(
  principal: CloudflareAccessPrincipal,
  options: BridgeOptions = {},
): Promise<CloudflareAccessSupabaseContext> {
  const environment = options.environment ?? process.env;
  if (!emailIntakeAccessBridgeEnabled(environment)) {
    throw new SupabaseIdentityBridgeError(
      "BRIDGE_DISABLED",
      "Cloudflare Access Supabase bridge is disabled",
    );
  }
  if (principal.kind !== "user") {
    throw new SupabaseIdentityBridgeError(
      "INTERACTIVE_IDENTITY_REQUIRED",
      "Service-token identities cannot receive a Supabase user identity",
    );
  }
  if (!validAccessIssuer(principal.issuer) || !validIdentityComponent(principal.subject)) {
    throw new SupabaseIdentityBridgeError(
      "ACCESS_IDENTITY_INVALID",
      "Verified Access principal has an invalid issuer or subject",
    );
  }

  const now = Math.floor((options.currentDate ?? new Date()).getTime() / 1_000);
  const accessExpiresAt = Math.floor(Date.parse(principal.expiresAt) / 1_000);
  if (!Number.isFinite(accessExpiresAt)) {
    throw new SupabaseIdentityBridgeError(
      "ACCESS_IDENTITY_INVALID",
      "Verified Access principal has an invalid expiry",
    );
  }
  if (accessExpiresAt - now < MIN_ACCESS_LIFETIME_SECONDS) {
    throw new SupabaseIdentityBridgeError(
      "ACCESS_ASSERTION_EXPIRING",
      "Cloudflare Access assertion is expired or too close to expiry",
    );
  }

  const config = bridgeConfigFromEnvironment(environment);
  let supabaseUserId: string | null;
  try {
    supabaseUserId = await resolveSupabaseOwnerForAccessIdentity(
      principal.issuer,
      principal.subject,
      { environment, fetch: options.fetch },
    );
  } catch (cause) {
    throw new SupabaseIdentityBridgeError(
      "MAPPING_RESOLUTION_FAILED",
      cause instanceof SupabaseIdentityResolverError
        ? `Access identity mapping could not be resolved (${cause.code})`
        : "Access identity mapping could not be resolved",
      { cause },
    );
  }
  if (!supabaseUserId) {
    throw new SupabaseIdentityBridgeError(
      "IDENTITY_NOT_ENROLLED",
      "Cloudflare Access identity is not enrolled",
    );
  }

  const expiresAt = Math.min(now + config.tokenTtlSeconds, accessExpiresAt);
  let token: string;
  try {
    const privateKey = await importJWK(config.signingJwk, "ES256");
    token = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: config.signingJwk.kid, typ: "JWT" })
      .setIssuer(`${config.supabaseUrl}/auth/v1`)
      .setAudience("authenticated")
      .setSubject(supabaseUserId)
      .setIssuedAt(now)
      .setNotBefore(now - 5)
      .setExpirationTime(expiresAt)
      .setJti(options.randomUUID?.() ?? crypto.randomUUID())
      .sign(privateKey);
  } catch (cause) {
    throw new SupabaseIdentityBridgeError(
      "BRIDGE_CONFIG_INVALID",
      "Supabase bridge signing key could not mint an ES256 token",
      { cause },
    );
  }

  const supabase = createClient(config.supabaseUrl, config.publishableKey, {
    accessToken: async () => token,
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: options.fetch ? { fetch: options.fetch } : undefined,
  });

  return { principal, supabaseUserId, supabase };
}

function bridgeConfigFromEnvironment(
  environment: SupabaseIdentityBridgeEnvironment,
): BridgeConfig {
  const supabaseUrl = normalizedSupabaseUrl(environment.NEXT_PUBLIC_SUPABASE_URL);
  const publishableKey = environment.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!publishableKey?.startsWith("sb_publishable_") || publishableKey.length <= 15) {
    throw new SupabaseIdentityBridgeError(
      "BRIDGE_CONFIG_INVALID",
      "SUPABASE_PUBLISHABLE_KEY must be an sb_publishable_ credential",
    );
  }

  const rawTtl = environment.SUPABASE_BRIDGE_JWT_TTL_SECONDS?.trim();
  const tokenTtlSeconds = rawTtl === undefined || rawTtl === ""
    ? DEFAULT_TOKEN_TTL_SECONDS
    : Number(rawTtl);
  if (
    !Number.isInteger(tokenTtlSeconds) ||
    tokenTtlSeconds < MIN_TOKEN_TTL_SECONDS ||
    tokenTtlSeconds > MAX_TOKEN_TTL_SECONDS
  ) {
    throw new SupabaseIdentityBridgeError(
      "BRIDGE_CONFIG_INVALID",
      `SUPABASE_BRIDGE_JWT_TTL_SECONDS must be an integer from ${MIN_TOKEN_TTL_SECONDS} to ${MAX_TOKEN_TTL_SECONDS}`,
    );
  }

  return {
    supabaseUrl,
    publishableKey,
    signingJwk: privateEs256Jwk(environment.SUPABASE_BRIDGE_SIGNING_JWK),
    tokenTtlSeconds,
  };
}

function privateEs256Jwk(rawJwk: string | undefined): BridgeConfig["signingJwk"] {
  let value: unknown;
  try {
    value = JSON.parse(rawJwk?.trim() ?? "");
  } catch (cause) {
    throw new SupabaseIdentityBridgeError(
      "BRIDGE_CONFIG_INVALID",
      "SUPABASE_BRIDGE_SIGNING_JWK must be a valid private JWK",
      { cause },
    );
  }
  if (
    !isRecord(value) ||
    value.kty !== "EC" ||
    value.crv !== "P-256" ||
    value.alg !== "ES256" ||
    !nonEmptyString(value.kid) ||
    !nonEmptyString(value.d) ||
    !nonEmptyString(value.x) ||
    !nonEmptyString(value.y)
  ) {
    throw new SupabaseIdentityBridgeError(
      "BRIDGE_CONFIG_INVALID",
      "SUPABASE_BRIDGE_SIGNING_JWK must be a private ES256 P-256 JWK with a kid",
    );
  }
  return value as BridgeConfig["signingJwk"];
}

function normalizedSupabaseUrl(rawUrl: string | undefined): string {
  let url: URL;
  try {
    url = new URL(rawUrl?.trim() ?? "");
  } catch (cause) {
    throw new SupabaseIdentityBridgeError(
      "BRIDGE_CONFIG_INVALID",
      "NEXT_PUBLIC_SUPABASE_URL must be a valid HTTPS origin",
      { cause },
    );
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    (url.pathname !== "/" && url.pathname !== "") ||
    url.search ||
    url.hash
  ) {
    throw new SupabaseIdentityBridgeError(
      "BRIDGE_CONFIG_INVALID",
      "NEXT_PUBLIC_SUPABASE_URL must be a valid HTTPS origin",
    );
  }
  return url.origin;
}

function validIdentityComponent(value: string): boolean {
  return value.length >= 1 && value.length <= 512 && value === value.trim();
}

function validAccessIssuer(value: string): boolean {
  if (!validIdentityComponent(value)) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.pathname === "/" || url.pathname === "") &&
      !url.search &&
      !url.hash &&
      url.hostname.endsWith(".cloudflareaccess.com") &&
      value === url.origin
    );
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
