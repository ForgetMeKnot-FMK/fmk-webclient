import { api } from "@/lib/FMK/api";
import { clearIndexCache, loadIndexCache, saveIndexCache } from "@/lib/indexCache";
import type { KnotAttributesRow, UserAttributesRow } from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { useOutboxStore } from "@/stores/outbox";
import { useSessionStore } from "@/stores/session";
import { useUserAttributesStore } from "@/stores/userAttributes";
import { useEventListener } from "@vueuse/core";
import { defineStore } from "pinia";
import { ref } from "vue";

// GET /sync answer: everything that changed after `since` (see the API spec, "Revisions & sync")
export type SyncResponse = {
  revision: number;
  knot_attributes: KnotAttributesRow[];
  knots: string[]; // ids of knots whose content changed
  deleted: string[];
  user_attributes: UserAttributesRow | null;
};

/**
 * Keeps this device up to date with the user's other devices.
 *
 * The server adds 1 to the user's revision on every write. This store keeps the
 * revision this device has seen, and asks the server what changed after it.
 */
export const useSyncStore = defineStore("sync", () => {
  const session = useSessionStore();

  // The user's revision this device is up to date with; null until the first pull
  const revision = ref<number | null>(null);

  let running: Promise<void> | null = null;
  let again = false;

  /**
   * One GET /sync: fetch what changed since the revision this device has, apply it
   * to the knots and the user attributes, and keep it on the device.
   *
   * The first pull starts from the copy kept on the device, if there is one
   * (see `restoreFromCache`), so it fetches only what changed since.
   *
   * @returns {Promise<void>} Resolves when applied
   * @throws {Error} If the request fails
   */
  async function pullOnce() {
    // First pull: show the index this device kept, then fetch only what changed since
    const since = revision.value ?? (await restoreFromCache());
    const knots = useKnotsStore();
    // Changes made offline go first, so the answer already has them
    await useOutboxStore().flush();
    // Let saves from a closed editor land first, so the answer already has them
    await knots.settle();
    const res = await api.get<SyncResponse>(`/sync?since=${since ?? 0}`);
    const full = since === null;
    knots.applySync(res, full);
    useUserAttributesStore().applySync(res.user_attributes, full);
    revision.value = Math.max(revision.value ?? 0, res.revision);
    await saveIndexCache(res, full);
  }

  /**
   * Shows the index kept in IndexedDB (lib/indexCache.ts), and returns its
   * revision. Null when there is no usable copy.
   *
   * 1. Load the kept rows and apply them like a full GET /sync answer.
   * 2. If none of them can be decrypted (another account's copy, or a new key),
   *    drop the copy and start from nothing: the pull then loads everything.
   *
   * Example: the copy is at revision 40. The cards show at once, and the pull
   * asks for ?since=40.
   *
   * @returns {Promise<number | null>} The copy's revision, or null without a usable copy
   */
  async function restoreFromCache() {
    const cached = await loadIndexCache();
    if (!cached) return null;
    const knots = useKnotsStore();
    try {
      knots.applySync({ ...cached, knots: [] }, true);
      if (cached.knot_attributes.length && !knots.cards.length) throw new Error("unreadable copy");
      useUserAttributesStore().applySync(cached.user_attributes, true);
      await useOutboxStore().applyWaiting(); // changes made offline, not sent yet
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
   * Gets what changed since the last pull, and applies it.
   *
   * 1. The first pull shows the index this device kept, and asks only for what
   *    changed since. Without a kept copy, it asks for everything (`since=0`).
   * 2. Later pulls ask only for what changed.
   * 3. A call made while a pull runs waits for it, and one more pull runs after
   *    it. So changes made during a pull are not missed.
   *
   * Example: the device is at revision 41. A phone saves two knots (42, 43).
   * The pull gets both rows and moves to 43.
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
   * Called with the revision a write of this device got back.
   *
   * 1. Exactly the next revision: nothing else happened in between. Just move to
   *    it.
   * 2. Higher than that: another device wrote in between. Pull.
   * 3. Not higher (an older answer that came in late): nothing to do.
   *
   * Example: the device is at 41. A save returns 42: move to 42. The next save
   * returns 45: another device wrote 43 and 44, so pull.
   *
   * @param {number} r The revision a write of this device got back
   */
  function noteRevision(r: number) {
    const current = revision.value;
    if (current === null || r <= current) return;
    if (r === current + 1) revision.value = r;
    else pull().catch(() => {}); // tried again on the next focus
  }

  // Coming back to the tab: catch up with the other devices and tabs. Also on a page that hasn't
  // synced yet (the editor, opened by its URL): its first pull starts from the kept index
  function refresh() {
    if (!session.isLoggedIn || !session.masterKey) return;
    pull().catch(() => {});
  }
  useEventListener(window, "focus", refresh);
  useEventListener(document, "visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });

  // Logout: also forgets the index kept on this device
  function clear() {
    revision.value = null;
    again = false;
    void clearIndexCache();
  }

  return { revision, pull, noteRevision, clear };
});
