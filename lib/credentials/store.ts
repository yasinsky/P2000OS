import { credentialGuide, CREDENTIAL_PROVIDERS, type CredentialProvider } from "./catalog";
import { decryptSecret, encryptSecret } from "./crypto";

export type CredentialStatus = "unchecked" | "valid" | "invalid";

export interface StoredCredential {
  provider: CredentialProvider;
  last4: string;
  status: CredentialStatus;
  checkedAt: string | null;
  updatedAt: string;
}

export class CredentialInputError extends Error {}

export function normaliseKey(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/** Rejects a key of the wrong shape before it is stored; returns the guide's complaint, if any. */
export function checkKeyShape(provider: string, key: string) {
  const guide = credentialGuide(provider);
  if (!guide) throw new CredentialInputError("Unknown provider.");
  if (!key || /\s/.test(key)) throw new CredentialInputError("Paste the key on its own, without spaces.");
  if (!guide.pattern.test(key)) throw new CredentialInputError(`That does not look like a ${guide.label} key (expected ${guide.example}).`);
}

export async function listCredentials(db: D1Database): Promise<StoredCredential[]> {
  try {
    const rows = await db.prepare(
      "SELECT provider, last4, status, checked_at AS checkedAt, updated_at AS updatedAt FROM workspace_credentials",
    ).all<StoredCredential>();
    return (rows.results ?? []).filter((row) => (CREDENTIAL_PROVIDERS as string[]).includes(row.provider));
  } catch {
    // Table is created by migration 0042; until then nothing is connected.
    return [];
  }
}

export async function saveCredential(db: D1Database, masterKey: string, workspaceId: string, provider: string, key: string, now = new Date()) {
  checkKeyShape(provider, key);
  const sealed = await encryptSecret(masterKey, workspaceId, provider, key);
  const at = now.toISOString();
  await db.prepare(`
    INSERT INTO workspace_credentials (provider, ciphertext, iv, last4, status, checked_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'unchecked', NULL, ?, ?)
    ON CONFLICT(provider) DO UPDATE SET ciphertext = excluded.ciphertext, iv = excluded.iv, last4 = excluded.last4,
      status = 'unchecked', checked_at = NULL, updated_at = excluded.updated_at
  `).bind(provider, sealed.ciphertext, sealed.iv, key.slice(-4), at, at).run();
}

export async function deleteCredential(db: D1Database, provider: string) {
  await db.prepare("DELETE FROM workspace_credentials WHERE provider = ?").bind(provider).run();
}

export async function setCredentialStatus(db: D1Database, provider: string, status: CredentialStatus, now = new Date()) {
  await db.prepare("UPDATE workspace_credentials SET status = ?, checked_at = ? WHERE provider = ?").bind(status, now.toISOString(), provider).run();
}

/** Decrypts one stored key. Server-side only: nothing returned to a browser calls this. */
export async function readCredential(db: D1Database, masterKey: string, workspaceId: string, provider: string): Promise<string | null> {
  const row = await db.prepare("SELECT ciphertext, iv FROM workspace_credentials WHERE provider = ?").bind(provider).first<{ ciphertext: string; iv: string }>();
  return row ? decryptSecret(masterKey, workspaceId, provider, row) : null;
}
