interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: Record<string, unknown>;
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<{ count: number; duration: number }>;
  dump(): Promise<ArrayBuffer>;
}

interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

declare module "cloudflare:workers" {
  export const env: {
    DB: D1Database;
    /** R2 bucket for original uploads (p2000-files); optional so local dev works without it. */
    FILES?: unknown;
    INGESTION_API_KEY?: string;
    NEXT_PUBLIC_SUPABASE_URL?: string;
    NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
    SUPABASE_PUBLISHABLE_KEY?: string;
    POLICY_AUD: string;
    TEAM_DOMAIN: string;
    [key: string]: unknown;
  };
  /** Extends the current request's lifetime until the promise settles. */
  export function waitUntil(promise: Promise<unknown>): void;
}

declare namespace NodeJS {
  interface ProcessEnv {
    /** Cloudflare Access application audience; deployment-specific. */
    readonly POLICY_AUD?: string;
    /** Cloudflare Access team origin or team hostname; deployment-specific. */
    readonly TEAM_DOMAIN?: string;
    /** Disabled-by-default rollout gate for the Access -> Supabase bridge. */
    readonly EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED?: string;
    /** Existing Supabase project URL; safe to expose, but validated server-side. */
    readonly NEXT_PUBLIC_SUPABASE_URL?: string;
    /** Legacy-named public credential used by the existing SSR clients. */
    readonly NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
    /** New-format public credential used with the short-lived mapped-user JWT. */
    readonly SUPABASE_PUBLISHABLE_KEY?: string;
    /** Dedicated new-format elevated credential; resolver-only and server-side. */
    readonly SUPABASE_BRIDGE_SECRET_KEY?: string;
    /** Private ES256 signing JWK; server-side in the P2000 Worker only. */
    readonly SUPABASE_BRIDGE_SIGNING_JWK?: string;
    /** Lifetime of the server-minted Supabase bearer, bounded to 30-300 seconds. */
    readonly SUPABASE_BRIDGE_JWT_TTL_SECONDS?: string;
    /** Slack app credentials for the Dataset connector; server-side only. */
    readonly SLACK_SIGNING_SECRET?: string;
    readonly SLACK_CLIENT_ID?: string;
    readonly SLACK_CLIENT_SECRET?: string;
  }
}
