import type { Knot } from "@/types/globals";
import Dexie, { type EntityTable } from "dexie";

/**
 * Knots this device has opened, prefetched or saved, kept in IndexedDB as the server has them
 * (still encrypted), so a knot opens offline after a restart. The index (lib/indexCache.ts)
 * has their cards; this has their contents.
 *
 * The total is capped (50 MB): the least recently used go first. A knot deleted on any device
 * is dropped at the next sync; logout clears everything. Every call ignores storage errors
 * (private windows, blocked storage): knots are then only fetched from the server.
 */

type CachedKnot = { id: string; knot: Knot; size: number; usedAt: number };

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
 * A kept knot (and notes that it was used now).
 *
 * @param {string} id The knot's id
 * @returns {Promise<Knot | null>} The knot as the server had it, or null when it isn't kept
 */
export async function getCachedKnot(id: string): Promise<Knot | null> {
  try {
    const kept = await db.knots.get(id);
    if (kept) await db.knots.update(id, { usedAt: Date.now() });
    return kept?.knot ?? null;
  } catch {
    return null;
  }
}

/**
 * Keeps a knot, then drops the least recently used ones while the total is over the cap.
 * An older revision than the one kept is ignored (a late answer).
 *
 * @param {Knot} knot The knot, as the server has it
 * @returns {Promise<void>} Resolves when done (storage errors are ignored)
 */
export async function putCachedKnot(knot: Knot) {
  try {
    const kept = await db.knots.get(knot.id);
    if (kept && kept.knot.revision > knot.revision) return;
    // A plain copy: the editor's knot is a Vue proxy (its `blob_ids` too), which IndexedDB can't
    // store
    const json = JSON.stringify(knot);
    await db.knots.put({ id: knot.id, knot: JSON.parse(json) as Knot, size: json.length, usedAt: Date.now() });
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
    // Not kept: fetched from the server next time
  }
}

// A knot that was deleted: its copy goes too
export async function deleteCachedKnots(ids: string[]) {
  try {
    await db.knots.bulkDelete(ids);
  } catch {
    // Nothing kept, or storage is blocked
  }
}

// Logout: forget every kept knot
export async function clearKnotCache() {
  try {
    await db.knots.clear();
  } catch {
    // Nothing kept, or storage is blocked
  }
}
