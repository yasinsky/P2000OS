import { currentWorkspace } from "./workspace/server";
import { ASSET_CONTENT_TYPES as CONTENT_TYPES, isAssetKey, type FileAsset } from "./file-asset-keys";

// Original uploads (.pdf, .pptx, .eml) live in the R2 bucket bound as FILES. Objects are
// content-addressed (sha-256 of the bytes), so uploading the same file twice stores it once.
// The evidence row keeps only the pointer, in metadata_json.file.asset.

type Bucket = {
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; size: number; httpMetadata?: { contentType?: string } } | null>;
  delete(key: string): Promise<void>;
};

/** The workspace's slice of the bucket: keys are prefixed so members never see the admin's files. */
function bucket(): Bucket | null {
  const { files, filesPrefix } = currentWorkspace();
  if (!files) return null;
  if (!filesPrefix) return files;
  return {
    put: (key, value, options) => files.put(filesPrefix + key, value, options),
    get: (key) => files.get(filesPrefix + key),
    delete: (key) => files.delete(filesPrefix + key),
  };
}

async function sha256(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Stores an original; returns null when no bucket is bound so imports still work without one. */
export async function storeOriginal(bytes: ArrayBuffer, type: string, name: string): Promise<FileAsset | null> {
  const files = bucket();
  if (!files || !(type in CONTENT_TYPES)) return null;
  const key = `files/${await sha256(bytes)}.${type}`;
  await files.put(key, bytes, { httpMetadata: { contentType: CONTENT_TYPES[type] } });
  return { key, size: bytes.byteLength, contentType: CONTENT_TYPES[type], name };
}

export async function readOriginal(key: string) {
  if (!isAssetKey(key)) return null;
  return bucket()?.get(key) ?? null;
}

export async function deleteOriginal(key: string): Promise<void> {
  if (isAssetKey(key)) await bucket()?.delete(key);
}

