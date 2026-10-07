import type { KnotAttributesRow, UserAttributesRow } from "@/lib/FMK/crypto";
import Dexie, { type EntityTable } from "dexie";

/**
 * The index as this device last saw it, kept in IndexedDB (Dexie), so the app can
 * show the cards at once on the next start and then fetch only what changed.
 *
 * Only server rows are kept, still encrypted under the master key (the same data
 * the server has). It is cleared on logout.
 *
 * - `knotAttributes`: one row per knot (the GET /sync rows).
 * - `meta`: `revision` (the GET /sync revision these rows are up to date with)
 *   and `userAttributes` (the user's row, or null).
 *
 * Every call ignores storage errors (private windows, blocked storage): then the
 * app just loads everything from the server, as before.
 */

type Meta = { key: string; value: unknown };

class IndexCacheDb extends Dexie {
  knotAttributes!: EntityTable<KnotAttributesRow, "knot_id">;
  meta!: EntityTable<Meta, "key">;
  constructor() {
    super("fmk-index");
    this.version(1).stores({ knotAttributes: "knot_id", meta: "key" });
  }
}
const db = new IndexCacheDb();

// What a GET /sync answer looks like, for the parts kept here
export type CachedIndex = {
  revision: number;
  knot_attributes: KnotAttributesRow[];
  deleted: string[];
  user_attributes: UserAttributesRow | null;
};

/**
 * Reads the kept index.
 *
 * @returns {Promise<CachedIndex | null>} The kept rows and their revision, or null when
 *   nothing is kept (or storage fails)
 */
export async function loadIndexCache(): Promise<CachedIndex | null> {
  try {
    return await db.transaction("r", db.knotAttributes, db.meta, async () => {
      const revision = (await db.meta.get("revision"))?.value;
      if (typeof revision !== "number") return null;
      return {
        revision,
        knot_attributes: await db.knotAttributes.toArray(),
        deleted: [],
        user_attributes: ((await db.meta.get("userAttributes"))?.value ??
          null) as UserAttributesRow | null,
      };
    });
  } catch {
    return null;
  }
}

/**
 * Reads only the kept user attributes row (labels, categories, theme), without
 * the knot rows. Used at start, so the theme applies on any page, before the
 * first sync.
 *
 * @returns {Promise<UserAttributesRow | null>} The row, or null when none is kept (or storage
 *   fails)
 */
export async function loadCachedUserAttributes(): Promise<UserAttributesRow | null> {
  try {
    return ((await db.meta.get("userAttributes"))?.value ?? null) as UserAttributesRow | null;
  } catch {
    return null;
  }
}

/**
 * Replaces the kept user attributes row, after this device saved a new one, so
 * a restart shows it before the next sync.
 *
 * @param {UserAttributesRow} row The row as the server now has it
 * @returns {Promise<void>} Resolves when done (storage errors are ignored)
 */
export async function saveCachedUserAttributes(row: UserAttributesRow) {
  try {
    await db.meta.put({ key: "userAttributes", value: row });
  } catch {
    // Not kept: the next sync brings it
  }
}

/**
 * Applies a GET /sync answer to the kept copy, in one transaction.
 *
 * 1. A full answer (`since=0`) has every row, so the old rows go first.
 * 2. Changed rows are written, deleted knots removed.
 * 3. The user attributes row is written when the answer has one (a full answer
 *    with none clears it).
 * 4. The answer's revision is stored last.
 *
 * @param {CachedIndex} res The GET /sync answer
 * @param {boolean} full Whether it is a full answer
 * @returns {Promise<void>} Resolves when done (storage errors are ignored)
 */
export async function saveIndexCache(res: CachedIndex, full: boolean) {
  try {
    await db.transaction("rw", db.knotAttributes, db.meta, async () => {
      if (full) await db.knotAttributes.clear();
      await db.knotAttributes.bulkPut(res.knot_attributes);
      await db.knotAttributes.bulkDelete(res.deleted);
      if (full || res.user_attributes)
        await db.meta.put({ key: "userAttributes", value: res.user_attributes });
      await db.meta.put({ key: "revision", value: res.revision });
    });
  } catch {
    // Not kept: the next start loads everything from the server
  }
}

/**
 * Forgets the kept index (on logout).
 *
 * @returns {Promise<void>} Resolves when done (storage errors are ignored)
 */
export async function clearIndexCache() {
  try {
    await db.transaction("rw", db.knotAttributes, db.meta, async () => {
      await db.knotAttributes.clear();
      await db.meta.clear();
    });
  } catch {
    // Nothing kept, or storage is blocked
  }
}
