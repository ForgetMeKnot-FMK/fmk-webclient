import type { KnotAttributesRow, UserAttributesRow } from "@/lib/FMK/crypto";
import Dexie, { type EntityTable } from "dexie";

/**
 **************************************************************************************************
 ****************************************** Index Cache *******************************************
 **************************************************************************************************
 *
 * The list of all knots in the index page is the representation of a list of Knot Attributes,
 * which is referred to as the "index" across this client. This index is cached locally using
 * IndexedDB, so that it is persistent on the device. Along with this data, the `revision` and
 * the user attributes are stored in this index cache as well.
 *
 * The index cache stores the data in encrypted form, like how we get it from the server. This
 * simplifies fetching from the cache, as we have the same format on either cache hit or miss.
 * The index cache does not deal with decryption. It is simply used to cache the relevant server
 * responses.
 *
 * The cache needs to be cleared upon logout.
 *
 * Note: This is different from the knot cache.
 *
 * What the index cache mainly contains:
 * + `knotAttributes`, i.e. one row per knot (see the response for GET requests made to `/sync`)
 * + `meta`, i.e. the user attributes, and `revision` (see `userAttributes.ts` and `sync.ts`)
 *
 * If there are any storage errors (private windows, or storage blocked), the calls to the index
 * cache are simply ignored, and the app loads everything from the server.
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

/**
 * What the response to GET requests made to `/sync` looks like, for the index cache.
 */
export type CachedIndex = {
  revision: number;
  knot_attributes: KnotAttributesRow[];
  deleted: string[];
  user_attributes: UserAttributesRow | null;
};

/**
 * Loads the index cache.
 *
 * @returns {Promise<CachedIndex | null>} The cached rows and their revision, or null when
 *          nothing has been cached (or when storage fails)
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
 * Reads only the cached user attributes row (labels, categories, theme), without
 * the knot rows.
 *
 * This needs to run at the start, so the app-wide configurations, such as the theme,
 * can apply on any page, before the first sync occurs.
 *
 * @returns {Promise<UserAttributesRow | null>} The row, or null when none has been cached
 *          (or when storage fails)
 */
export async function loadCachedUserAttributes(): Promise<UserAttributesRow | null> {
  try {
    return ((await db.meta.get("userAttributes"))?.value ?? null) as UserAttributesRow | null;
  } catch {
    return null;
  }
}

/**
 * Replaces the cached user attributes row, after this device has saved a new one,
 * so that the UI can immediately show the newer state before the next sync.
 *
 * An example of this is when the user updates the theme.
 *
 * @param {UserAttributesRow} row The row as the server now has it
 * @returns {Promise<void>} Resolves when done (storage errors are ignored)
 */
export async function saveCachedUserAttributes(row: UserAttributesRow): Promise<void> {
  try {
    await db.meta.put({ key: "userAttributes", value: row });
  } catch {
    /* Storage for the cache is unavailable, needs re-sync */
  }
}

/**
 * Applies the GET `/sync` response to the cached copy, in one transaction.
 *
 * Steps:
 * 1. A full sync response (`since=0`) contains every row, so the previous rows need to
 *    be cleared out first, to make way for a fresh state.
 * 2. Modified rows are written to the cache, and deleted knots removed from the cache.
 * 3. The user attributes row is written when the response contains the user attributes row.
 *    If the full sync response does not contain this row, this row simply does not exist.
 *    So it must be cleared on the index cache as well.
 * 4. The `revision` value found in the response is stored last.
 *
 * @param {CachedIndex} res The response received for the GET request made to `/sync`
 * @param {boolean} full Whether it is a full sync response
 * @returns {Promise<void>} Resolves when done (storage errors are ignored here)
 */
export async function saveIndexCache(res: CachedIndex, full: boolean): Promise<void> {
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
    /* Storage for the cache is unavailable, needs re-sync */
  }
}

/**
 * Clears the index cache (to be used on logout).
 *
 * @returns {Promise<void>} Resolves when done (storage errors are ignored)
 */
export async function clearIndexCache(): Promise<void> {
  try {
    await db.transaction("rw", db.knotAttributes, db.meta, async () => {
      await db.knotAttributes.clear();
      await db.meta.clear();
    });
  } catch {
    /* Storage is blocked, so there was no cache to clear */
  }
}
