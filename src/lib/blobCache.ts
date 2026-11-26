import Dexie, { type EntityTable } from "dexie";

/**
 **************************************************************************************************
 ************************************** Blob (image) Cache ****************************************
 **************************************************************************************************
 *
 * A blob represents the bytes of an image in encrypted form. We cache them locally on-device
 * using IndexedDB. This is done so that images added offline can show up on the UI even if we
 * are offline. While online, downloaded blobs are cached as well. Every blob also needs to have
 * its own wrapped key, so that it can be decrypted to get the image back.
 *
 * The blob cache, similar to the knot cache, can be arbitrarily large, so we cap it at 200 MB.
 * We clear up the cache (least recently used blob entries will be cleared first) when we surpass
 * this size cap.
 */

export type CachedBlob = {
  id: string;
  /**
   * Encrypted blob bytes
   */
  data: Uint8Array;
  wrappedKey: string;
  wrappedKeyIv: string;
  size: number;
  usedAt: number;
};

/**
 * Maximum size cap for the whole blob cache.
 */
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
 * Fetches a blob from the cache if available.
 *
 * When a blob is accessed this way,
 * its "last used" timestamp is updated with the current time.
 *
 * @param {string} id The blob's ID
 * @returns {Promise<CachedBlob | null>} The blob, or null when it isn't cached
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
 * Caches a blob, and then drops the least recently used entries in case the current
 * blob cache size exceeds the maximum size cap.
 *
 * Note: If the storage is blocked, the blob is not cached.
 *
 * @param {Omit<CachedBlob, "usedAt" | "size">} blob The blob
 * @returns {Promise<void>} Resolves when done
 */
export async function putCachedBlob(blob: Omit<CachedBlob, "usedAt" | "size">): Promise<void> {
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
    /* Not cached, need to fetch from the server */
  }
}

/**
 * Clears the blob cache if it exists.
 *
 * Needs to be called on logout.
 *
 * @returns {Promise<void>} Resolves when done
 */
export async function clearBlobCache(): Promise<void> {
  try {
    await db.blobs.clear();
  } catch {
    /* Storage blocked, nothing to clear */
  }
}
