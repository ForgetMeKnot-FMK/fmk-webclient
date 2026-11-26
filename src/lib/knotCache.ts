import type { Knot } from "@/types/globals";
import Dexie, { type EntityTable } from "dexie";

/**
 **************************************************************************************************
 ****************************************** Knot Cache ********************************************
 **************************************************************************************************
 *
 * Knot contents are cached on-device, in IndexedDB. The cached knot is always in encrypted form,
 * and the cached row's structure is the same as that of the row returned by the server.
 * This makes it easier for us to work with the row received during either a cache hit or miss.
 *
 * The knot contents can be arbitrarily large, so we need to cap the maximum allowed space that
 * the full knot cache can take. Currently, it's set to 50 MB (see `MAX_TOTAL`).
 *
 * The knot cache must be cleared on logout.
 *
 * Note: This is different from the index cache. It caches the knot's contents.
 */

/**
 * Represents a cached knot entry.
 */
type CachedKnot = { id: string; knot: Knot; size: number; usedAt: number };

/**
 * Maximum allowed size for the whole knot cache.
 */
const MAX_TOTAL = 50 * 1024 * 1024;

class KnotCacheDb extends Dexie {
  knots!: EntityTable<CachedKnot, "id">;
  constructor() {
    super("fmk-knots");
    this.version(1).stores({ knots: "id, usedAt" });
  }
}
const db = new KnotCacheDb();

/**
 * Fetches a cached knot.
 *
 * When a knot is accessed this way,
 * its "last used" timestamp is updated with the current time.
 *
 * @param {string} id The knot's ID
 * @returns {Promise<Knot | null>} The knot entry,
 *          or null when it has not been cached.
 *          If a knot is returned, it uses the same format used
 *          by the server when it responds with a knot entry.
 */
export async function getCachedKnot(id: string): Promise<Knot | null> {
  try {
    const cached = await db.knots.get(id);
    if (cached) await db.knots.update(id, { usedAt: Date.now() });
    return cached?.knot ?? null;
  } catch {
    return null;
  }
}

/**
 * Caches a knot, and then drops the least recently used entries in case the current
 * knot cache size exceeds the maximum size cap.
 *
 * A revision that is older than the one that is cached is ignored.
 * This implies that the server has provided us with a late response.
 *
 * Note: If the storage is blocked, the knot is not cached.
 *
 * @param {Knot} knot The knot returned by the server
 * @returns {Promise<void>} Resolves when done
 */
export async function putCachedKnot(knot: Knot): Promise<void> {
  try {
    const kept = await db.knots.get(knot.id);
    if (kept && kept.knot.revision > knot.revision) return;
    /**
     * The Knot as a JSON string.
     *
     * This MUST be the stringified form of a plain JS object,
     * NOT the editor's knot.
     *
     * This is because the editor's knot is a Vue proxy.
     * So we use a plain copy of the knot to write to IndexedDB.
     */
    const json = JSON.stringify(knot);
    await db.knots.put({
      id: knot.id,
      knot: JSON.parse(json) as Knot,
      size: json.length,
      usedAt: Date.now(),
    });
    let total = 0;
    await db.knots.each((k) => void (total += k.size));
    if (total <= MAX_TOTAL) return;
    for (const k of await db.knots.orderBy("usedAt").toArray()) {
      if (total <= MAX_TOTAL) break;
      if (k.id === knot.id) continue;
      await db.knots.delete(k.id);
      total -= k.size;
    }
  } catch {
    /* Not cached, need to fetch from the server */
  }
}

/**
 * Deletes cached knots by their IDs.
 *
 * @param {string[]} ids The list of knot IDs to delete from the knot cache
 * @returns {Promise<void>} Resolves when done
 */
export async function deleteCachedKnots(ids: string[]): Promise<void> {
  try {
    await db.knots.bulkDelete(ids);
  } catch {
    /* Storage blocked, nothing to delete */
  }
}

/**
 * Clears the knot cache.
 *
 * Needs to be called on logout.
 *
 * @returns {Promise<void>} Resolves when done
 */
export async function clearKnotCache(): Promise<void> {
  try {
    await db.knots.clear();
  } catch {
    /* Storage blocked, nothing to clear */
  }
}
