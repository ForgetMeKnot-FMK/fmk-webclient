import Dexie, { type EntityTable } from "dexie";

/**
 * Blobs (images) kept on this device, still encrypted, so images seen before show offline
 * and open without a download. Each comes with its wrapped key, as the server keeps it.
 *
 * The total is capped (200 MB): the least recently used go first. Logout clears it. Every
 * call ignores storage errors (private windows, blocked storage): images are then fetched
 * from the server each time.
 */

export type CachedBlob = {
  id: string;
  data: Uint8Array; // encrypted
  wrappedKey: string;
  wrappedKeyIv: string;
  size: number;
  usedAt: number;
};

const MAX_TOTAL = 200 * 1024 * 1024;

class BlobCacheDb extends Dexie {
  blobs!: EntityTable<CachedBlob, "id">;
  constructor() {
    super("fmk-blobs");
    this.version(1).stores({ blobs: "id, usedAt" });
  }
}
const db = new BlobCacheDb();

/**
 * A kept blob (and notes that it was used now).
 *
 * @param {string} id The blob's id
 * @returns {Promise<CachedBlob | null>} The blob, or null when it isn't kept
 */
export async function getCachedBlob(id: string): Promise<CachedBlob | null> {
  try {
    const blob = await db.blobs.get(id);
    if (blob) await db.blobs.update(id, { usedAt: Date.now() });
    return blob ?? null;
  } catch {
    return null;
  }
}

/**
 * Keeps a blob, then drops the least recently used ones while the total is over the cap.
 *
 * @param {Omit<CachedBlob, "usedAt" | "size">} blob The blob
 * @returns {Promise<void>} Resolves when done (storage errors are ignored)
 */
export async function putCachedBlob(blob: Omit<CachedBlob, "usedAt" | "size">) {
  try {
    await db.blobs.put({ ...blob, size: blob.data.length, usedAt: Date.now() });
    let total = 0;
    await db.blobs.each((b) => void (total += b.size));
    if (total <= MAX_TOTAL) return;
    for (const b of await db.blobs.orderBy("usedAt").toArray()) {
      if (total <= MAX_TOTAL) break;
      if (b.id === blob.id) continue;
      await db.blobs.delete(b.id);
      total -= b.size;
    }
  } catch {
    // Not kept: fetched from the server next time
  }
}

// Logout: forget every kept blob
export async function clearBlobCache() {
  try {
    await db.blobs.clear();
  } catch {
    // Nothing kept, or storage is blocked
  }
}
