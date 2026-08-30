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
    INGESTION_API_KEY?: string;
    POLICY_AUD: string;
    TEAM_DOMAIN: string;
    [key: string]: unknown;
  };
}

declare namespace NodeJS {
  interface ProcessEnv {
    /** Cloudflare Access application audience; deployment-specific. */
    readonly POLICY_AUD?: string;
    /** Cloudflare Access team origin or team hostname; deployment-specific. */
    readonly TEAM_DOMAIN?: string;
  }
}
