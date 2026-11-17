import { activeWorkspace, type Workspace } from "../workspace/context";
import type { CredentialProvider } from "./catalog";
import { readCredential } from "./store";

/**
 * Which key a call uses: the workspace's own connected key if there is one, otherwise the shared
 * (pooled) key from the Worker secrets. Own keys are loaded once per minute per workspace by the
 * Worker before a request runs, so call sites stay synchronous.
 */

export type KeySource = "own" | "pooled";
export interface ResolvedKey { value: string; source: KeySource }

const POOLED_ENV: Record<CredentialProvider, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google: "GEMINI_API_KEY",
  firecrawl: "FIRECRAWL_API_KEY",
  tavily: "TAVILY_API_KEY",
  browserless: "BROWSERLESS_API_TOKEN",
};

const TTL_MS = 60_000;
const loaded = new Map<string, { keys: Map<CredentialProvider, string>; version: string; expires: number }>();

export function clearWorkspaceKeys(workspaceId?: string) {
  if (workspaceId) loaded.delete(workspaceId); else loaded.clear();
}

/** Fetches and decrypts the workspace's own keys unless they were loaded in the last minute. */
export async function loadWorkspaceKeys(workspace: Workspace, masterKey: string | undefined, now = Date.now()) {
  const cached = loaded.get(workspace.id);
  if (cached && cached.expires > now) return;
  const keys = new Map<CredentialProvider, string>();
  let version = "";
  if (masterKey) {
    try {
      const rows = (await workspace.db.prepare("SELECT provider, updated_at AS updatedAt FROM workspace_credentials ORDER BY provider").all<{ provider: CredentialProvider; updatedAt: string }>()).results ?? [];
      for (const row of rows) {
        try {
          const value = await readCredential(workspace.db, masterKey, workspace.id, row.provider);
          if (value) { keys.set(row.provider, value); version += `${row.provider}@${row.updatedAt};`; }
        } catch (error) {
          // An unreadable key (master key changed) is ignored, so the pooled key applies instead.
          console.warn("workspace_key_unreadable", workspace.id, row.provider, error instanceof Error ? error.name : "error");
        }
      }
    } catch {
      // Table is created by migration 0042; until then there are no own keys.
    }
  }
  loaded.set(workspace.id, { keys, version, expires: now + TTL_MS });
}

export function resolveKey(provider: CredentialProvider): ResolvedKey | undefined {
  const own = activeWorkspace() ? loaded.get(activeWorkspace()!.id)?.keys.get(provider) : undefined;
  if (own) return { value: own, source: "own" };
  const pooled = process.env[POOLED_ENV[provider]]?.trim();
  return pooled ? { value: pooled, source: "pooled" } : undefined;
}

/** Providers that have a shared (Worker secret) key, so the settings page can say which keys already work. */
export function pooledProviders(): CredentialProvider[] {
  return (Object.keys(POOLED_ENV) as CredentialProvider[]).filter((provider) => Boolean(process.env[POOLED_ENV[provider]]?.trim()));
}

/** Just the key text, for call sites that only need to know whether and with what to call. */
export function providerKey(provider: CredentialProvider): string | undefined {
  return resolveKey(provider)?.value;
}

/** Changes whenever the workspace's own keys change; services built from keys rebuild when it does. */
export function keysVersion(): string {
  const workspace = activeWorkspace();
  return (workspace ? loaded.get(workspace.id)?.version : undefined) ?? "";
}
