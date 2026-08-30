import { createClient } from "@supabase/supabase-js";

const OWNER_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ResolverDatabase = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: {
      resolve_cloudflare_access_owner: {
        Args: { p_issuer: string; p_subject: string };
        Returns: string | null;
      };
    };
  };
};

export type SupabaseIdentityResolverErrorCode =
  | "RESOLVER_CONFIG_INVALID"
  | "RESOLVER_REQUEST_FAILED"
  | "RESOLVER_RESPONSE_INVALID";

export class SupabaseIdentityResolverError extends Error {
  constructor(
    readonly code: SupabaseIdentityResolverErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "SupabaseIdentityResolverError";
  }
}

type ResolveIdentityOptions = {
  environment?: SupabaseIdentityResolverEnvironment;
  fetch?: typeof fetch;
};

export type SupabaseIdentityResolverEnvironment = {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_BRIDGE_SECRET_KEY?: string;
};

/**
 * The bridge's elevated credential is deliberately confined to this function.
 * Its client is not exported and can invoke only the single typed resolver RPC.
 */
export async function resolveSupabaseOwnerForAccessIdentity(
  issuer: string,
  subject: string,
  options: ResolveIdentityOptions = {},
): Promise<string | null> {
  if (!issuer || !subject || issuer.length > 512 || subject.length > 512) {
    throw new SupabaseIdentityResolverError(
      "RESOLVER_CONFIG_INVALID",
      "Cloudflare Access issuer and subject must be bounded non-empty strings",
    );
  }

  const environment = options.environment ?? process.env;
  const supabaseUrl = normalizedSupabaseUrl(
    environment.NEXT_PUBLIC_SUPABASE_URL,
  );
  const bridgeSecret = environment.SUPABASE_BRIDGE_SECRET_KEY?.trim();
  if (!bridgeSecret?.startsWith("sb_secret_") || bridgeSecret.length <= 10) {
    throw new SupabaseIdentityResolverError(
      "RESOLVER_CONFIG_INVALID",
      "SUPABASE_BRIDGE_SECRET_KEY must be a dedicated sb_secret_ credential",
    );
  }

  const resolver = createClient<ResolverDatabase>(supabaseUrl, bridgeSecret, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: options.fetch ? { fetch: options.fetch } : undefined,
  });

  const { data, error } = await resolver.rpc(
    "resolve_cloudflare_access_owner",
    { p_issuer: issuer, p_subject: subject },
  );
  if (error) {
    throw new SupabaseIdentityResolverError(
      "RESOLVER_REQUEST_FAILED",
      `Supabase identity resolver failed (${error.code || "unknown"})`,
      { cause: error },
    );
  }
  if (data === null) return null;
  if (typeof data !== "string" || !OWNER_UUID_PATTERN.test(data)) {
    throw new SupabaseIdentityResolverError(
      "RESOLVER_RESPONSE_INVALID",
      "Supabase identity resolver returned an invalid owner UUID",
    );
  }
  return data;
}

function normalizedSupabaseUrl(rawUrl: string | undefined): string {
  let url: URL;
  try {
    url = new URL(rawUrl?.trim() ?? "");
  } catch (cause) {
    throw new SupabaseIdentityResolverError(
      "RESOLVER_CONFIG_INVALID",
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
    throw new SupabaseIdentityResolverError(
      "RESOLVER_CONFIG_INVALID",
      "NEXT_PUBLIC_SUPABASE_URL must be a valid HTTPS origin",
    );
  }
  return url.origin;
}
