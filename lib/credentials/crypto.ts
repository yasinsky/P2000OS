/**
 * AES-GCM encryption for stored provider keys. The data key is derived from CREDENTIALS_MASTER_KEY
 * (a Worker secret), and the workspace and provider are bound in as associated data, so a row
 * copied to another workspace or provider will not decrypt.
 */

const encoder = new TextEncoder();

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function dataKey(masterKey: string) {
  if (masterKey.trim().length < 32) throw new Error("CREDENTIALS_MASTER_KEY must be at least 32 characters.");
  const material = await crypto.subtle.importKey("raw", encoder.encode(masterKey), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode("pmm-os-credentials-v1"), info: encoder.encode("workspace-credentials") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function context(workspaceId: string, provider: string) {
  return encoder.encode(`${workspaceId}:${provider}`);
}

export async function encryptSecret(masterKey: string, workspaceId: string, provider: string, plaintext: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await dataKey(masterKey);
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: context(workspaceId, provider) }, key, encoder.encode(plaintext));
  return { ciphertext: toBase64(new Uint8Array(sealed)), iv: toBase64(iv) };
}

export async function decryptSecret(masterKey: string, workspaceId: string, provider: string, sealed: { ciphertext: string; iv: string }) {
  const key = await dataKey(masterKey);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(sealed.iv), additionalData: context(workspaceId, provider) },
    key,
    fromBase64(sealed.ciphertext),
  );
  return new TextDecoder().decode(plain);
}
