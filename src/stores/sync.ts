import { api } from "@/lib/FMK/api";
import type { KnotAttributesRow, UserAttributesRow } from "@/lib/FMK/crypto";
import { clearIndexCache, loadIndexCache, saveIndexCache } from "@/lib/indexCache";
import { useKnotsStore } from "@/stores/knots";
import { useOutboxStore } from "@/stores/outbox";
import { useSessionStore } from "@/stores/session";
import { useUserAttributesStore } from "@/stores/userAttributes";
import { useEventListener } from "@vueuse/core";
import { defineStore } from "pinia";
import { ref } from "vue";

/**
 **************************************************************************************************
 *********************************** Revisions: A Brief Overview **********************************
 **************************************************************************************************
 *
 * Revisions are numbers, one counter for each user. Every row they own is "stamped" with it.
 * Here, rows include the user's knots, knot attributes, and their (user) attributes.
 *
 * Whenever a write occurs (say on knot A):
 *
 * 1. User's revision is incremented by 1 (say it was n before, it will become n+1 now)
 * 2. The row that was written (in this case, A) will be stamped with the user's revision (n+1)
 *
 * When something else is written afterwards (say, knot B):
 *
 * 1. User's new revision becomes n+2
 * 2. The row (B) will be stamped with the user's revision (n+2)
 *
 * Note: Every write will count, i.e. saving a knot, its attributes, deleting it, or
 * any changes made to the user attributes.
 *
 * We use this revision number in three cases:
 *
 * + Syncing:       Each device remembers the last revision it has seen. If they ask the server,
 *                  "What changed since `n`?" (where n is a revision number), the server can
 *                  respond with the relevant knots.
 *                  i.e. it gives us the newer changes needed to sync.
 *
 * + Newest Wins:   All the knot cards contain this revision number, so if we find that
 *                  the server gave us a knot back, that we already have, with a lower
 *                  revision number, we can treat that as an "older answer arriving late".
 *
 * + Conflicts:     Knot edit operations always say which revision the edit was based on.
 *                  In the case that another device has saved the knot after a revision `r`,
 *                  (edit B), the server refuses this device's edit (edit A) which is also
 *                  based on revision `r`, with a 409 (Conflict). When this happens:
 *
 *                  - An open editor faced with the conflict asks if the user wants to keep
 *                    the other version, keep their own version, or to keep both (their own
 *                    version ends up becoming a copy of the original knot).
 *
 *                  - Any edit waiting in the outbox will always keep both. i.e. edit B stays
 *                    on the original knot, and edit A is saved as a copy.
 */

/**
 **************************************************************************************************
 *************************************** Caches: Some Notes ***************************************
 **************************************************************************************************
 *
 * There are two kinds of caches for knots referenced in this file. One is the Knot cache, another
 * is the Index cache.
 * The former is dealt with in `lib/knotCache.ts` and the latter in `lib/indexCache.ts`.
 *
 * The Knot cache stores the contents of a knot.
 * The Index cache stores the knot cards (i.e. the attributes for the user and the knots).
 *
 * Both make use of IndexedDB.
 */

/**
 **************************************************************************************************
 ***************************************** The Sync Store *****************************************
 **************************************************************************************************
 */

/**
 * The server's response to GET `/sync` requests
 *
 * Contains everything that changed after `since`
 */
export type SyncResponse = {
  revision: number;
  knot_attributes: KnotAttributesRow[];
  /* IDs for the knots which had their contents modified */
  knots: string[];
  deleted: string[];
  user_attributes: UserAttributesRow | null;
};

/**
 * Keeps this device up-to-date with the user's other devices.
 *
 * The server adds 1 to the user's revision on each write.
 * This store keeps the revision this device has seen,
 * and asks the server what changed after it.
 */
export const useSyncStore = defineStore("sync", () => {
  const session = useSessionStore();

  /**
   * The user's revision this device is up to date with.
   *
   * Should be `null` until the first pull.
   */
  const revision = ref<number | null>(null);

  let running: Promise<void> | null = null;
  let again = false;

  /**
   * One GET request made to `/sync`
   *
   * Steps:
   * 1. Fetches what changed since the revision this device has
   * 2. Applies it to the knots and the user attributes
   * 3. Keep it on the device
   *
   * Note: The first pull starts from the copy kept on the device, if one exists
   * (see `restoreFromCache`), therefore fetching only what has changed since.
   *
   * @returns {Promise<void>} Resolves when applied
   * @throws {Error} If the request fails
   */
  async function pullOnce(): Promise<void> {
    /**
     * Before the first pull, `since` is the revision of the local copy.
     * If there is no local copy, `since` is `null`.
     * After the pull, `revision` is updated to the latest value we know.
     */
    const since = revision.value ?? (await restoreFromCache());
    const knots = useKnotsStore();

    /**
     * We want the sync request's response to include our offline changes,
     * so the changes made offline are the first to be sent out
     */
    await useOutboxStore().flush();

    /**
     * We also want the response to include any left-over changes from a closed editor,
     * so we allow saves from a closed editor to complete.
     */
    await knots.settle();

    /**
     * Finally, we send the sync request to the server.
     * If since is `0` or `null`, we ask the server to send _everything_.
     */
    const res = await api.get<SyncResponse>(`/sync?since=${since ?? 0}`);
    const full = since === null;

    /* Apply the received changes to the knots in our local state */
    knots.applySync(res, full);

    /* Update the user's attributes and then the revision number, in our local state */
    useUserAttributesStore().applySync(res.user_attributes, full);
    revision.value = Math.max(revision.value ?? 0, res.revision);

    /* Apply the received changes to the on-device index cache */
    await saveIndexCache(res, full);
  }

  /**
   * Loads the on-device index cache (see lib/indexCache.ts),
   * and returns the latest revision number.
   *
   * This mostly resembles what happens with the GET `/sync` request, but this is faster,
   * as the changes are loaded from IndexedDB, rather than the server.
   *
   * On a "cache-miss", we need to sync with the server.
   *
   * Steps:
   * 1. Load the entries from the on-device index cache
   * 2. Apply them like a full GET `/sync` response.
   * 3. Apply the changes still waiting in the outbox (`applyWaiting`).
   * 4. If the copy can't be used (undecryptable), drop it and return `null`, so that
   *    the pull asks the server for everything.
   * 5. Otherwise, set this device's revision to the copy's, and return it.
   *
   * Example case:
   * 1. The copy is at revision 40.
   * 2. The cards show at once, and the pull asks for ?since=40.
   *
   * @returns {Promise<number | null>} The copy's revision, or null without a usable copy
   */
  async function restoreFromCache(): Promise<number | null> {
    const cached = await loadIndexCache();
    if (!cached) return null;
    const knots = useKnotsStore();
    try {
      knots.applySync({ ...cached, knots: [] }, true);
      if (cached.knot_attributes.length && !knots.cards.length) {
        throw new Error("unreadable copy");
      }
      useUserAttributesStore().applySync(cached.user_attributes, true);

      /* Changes made offline that were not sent yet */
      await useOutboxStore().applyWaiting();
    } catch {
      knots.clear();
      useUserAttributesStore().clear();
      await clearIndexCache();
      return null;
    }
    revision.value = cached.revision;
    return cached.revision;
  }

  /**
   * Gets what changed since the last pull, and then applies it.
   *
   * Steps:
   *
   * 1. Check for the local copy of the knots and if it exists, ask the server for the changes
   *    since the last revision.
   * 2. If the local copy does not exist, ask the server for everything (`since=0`).
   * 3. For either case, the later requests ask the server only for "what changed".
   * 4. If a pull is called during an already running pull, it waits for the first to complete,
   *    then the second pull runs.
   *    If many pulls are stacked this way, only one extra pull occurs.
   *
   * Example case:
   * 1. The device is at revision 41.
   * 2. A phone saves two knots (42, 43).
   * 3. The pull gets both rows.
   * 4. The changes are applied from the pull.
   * 5. The revision is updated to 43.
   *
   * @returns {Promise<void>} Resolves when this pull, and any one queued after it, is done
   */
  function pull(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await pullOnce();
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  /**
   * Called with the revision number received for a `write` operation
   * (that was done by the current device). Decides what we should do,
   * based on how it compares to our local revision number.
   *
   * Decisions:
   *
   * 1. If we have exactly the next revision, i.e. (r == current + 1),
   *    then it means that nothing else has happened in between.
   *    We can simply increment our local revision number to match.
   *
   * 2. If we have a value higher than that, i.e. (r > current + 1),
   *    then it means that another device has written in between.
   *    We need to pull (with `since=current`).
   *
   * 3. If our local copy is the same or higher, or if there is no local revision,
   *    then we have nothing to do.
   *
   * Example case:
   * 1. The device is at 41.
   * 2. A save returns 42, so we just move to 42.
   * 3. The next save returns 45, i.e. another device wrote 43 and 44, so we pull.
   *
   * @param {number} r The revision a write of this device got back
   */
  function noteRevision(r: number) {
    const current = revision.value;
    if (current === null || r <= current) return;
    if (r === current + 1) revision.value = r;
    else
      pull().catch(() => {
        /* Retry the pull on the next focus */
      });
  }

  /**
   * Catches up with the other devices and tabs.
   *
   * Refresh (pull) happens when we change focus back to the tab or simply come back to it.
   *
   * Note: We do not auto-refresh for guests.
   *
   * The first pull is started from the local cache.
   */
  function refresh() {
    if (!session.isLoggedIn || !session.masterKey) return;
    pull().catch(() => {});
  }
  useEventListener(window, "focus", refresh);
  useEventListener(document, "visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });

  /**
   * Upon logging out, the local cache is cleared,
   * along with some state values, like the local revision.
   */
  function clear() {
    revision.value = null;
    again = false;
    void clearIndexCache();
  }

  return { revision, pull, noteRevision, clear };
});
