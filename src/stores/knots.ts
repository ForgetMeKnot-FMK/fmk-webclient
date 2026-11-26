import type { AutosaveInitial } from "@/composables/useAutosave";
import { api, ApiError } from "@/lib/FMK/api";
import {
  decryptAttributes,
  decryptContent,
  metaOf,
  previewOf,
  seal,
  titleOf,
  unwrapKnotKey,
  type KnotAttributesData,
  type KnotAttributesRow,
  type KnotCover,
  type KnotMeta,
} from "@/lib/FMK/crypto";
import { deleteCachedKnots, getCachedKnot, putCachedKnot } from "@/lib/knotCache";
import { knotBlobIds } from "@/lib/knotImages";
import {
  isLocalId,
  newLocalId,
  useOutboxStore,
  type KnotAttributesWriteResult,
} from "@/stores/outbox";
import { useSessionStore } from "@/stores/session";
import { useSyncStore, type SyncResponse } from "@/stores/sync";
import type { Knot } from "@/types/globals";
import sodium from "libsodium-wrappers-sumo";
import { LRUCache } from "lru-cache";
import { defineStore } from "pinia";
import { ref } from "vue";

/**
 * Knot card data
 *
 * Used for taking the latest revision across multiple instances of the same knot attributes row.
 * Revision is 0 if unknown. Older rows are ignored.
 */
export type KnotCardData = KnotAttributesData & { id: string; updatedAt: number; revision: number };
/**
 * Opened knot state
 *
 * Notes:
 * + Here, "Opened" refers to the fact that a knot has been decrypted
 * + Used for tracking the markdown state, and the initial save state
 * + The initial save state contains knot details like the key, metadata, etc.
 * + For knots that already exist, this is filled out
 */
export type OpenedKnot = { markdown: string; initial: AutosaveInitial };

/**
 * Size of the opened-knots cache
 *
 * Notes:
 * + Here, "opened" refers to the fact that a knot has been decrypted
 * + At all times, we maintain an LRU cache of opened knots
 * + To preserve memory, this is limited by an env var (defaults to 20)
 */
const openedSize = Math.floor(Number(import.meta.env.VITE_OPENED_KNOTS_CACHE_SIZE));
const OPENED_MAX = openedSize > 0 ? openedSize : 20;

/**
 * Error thrown when a knot cannot be opened offline
 *
 * Reason for this happening is when the knot was never opened or saved when online,
 * thus it has no copy stored locally.
 */
export class NotOnDeviceError extends Error {}

/**
 * Whether the service is unreachable
 *
 * Returns `false` when the error is not due to the server being unreachable
 *
 * Returns `true` when we have:
 * + A timed-out request (408)
 * + Too many requests (429)
 * + Some kind of server-side error (>= 500)
 *
 * Note: If the server is offline, fetch throws a `TypeError`
 */
const unreachable = (e: unknown) =>
  e instanceof TypeError ||
  (e instanceof ApiError && (e.status === 408 || e.status === 429 || e.status >= 500));

/**
 * Decrypted knots stored strictly in-memory
 *
 * This data is never supposed to reach storage, and is wiped on logout.
 * The data that is kept in storage (on-device), must be in encrypted form.
 *
 * Further details in: `lib/knotCache.ts`
 */
export const useKnotsStore = defineStore("knots", () => {
  const session = useSessionStore();

  function masterKey() {
    if (!session.masterKey) throw new Error("No master key");
    return session.masterKey;
  }

  /**
   * Knot cards
   *
   * A knot card is the visualized form of a knot's attributes.
   * This contains some metadata, some details like label, color, etc.,
   * and some content-specific things, like the title and preview text.
   *
   * To fetch a collection of knots to list out in an index, we can
   * therefore fetch a collection of their attributes only.
   *
   * Fetching the content for each knot can be expensive, as they can
   * be arbitrarily large, with a lot of images.
   *
   * Note: The `KnotCardData` objects contain knot attributes in decrypted form
   */
  const cards = ref<KnotCardData[]>([]);
  const loaded = ref(false);
  const unreadable = ref(0);
  const unreadableIds = new Set<string>();

  /**
   * Knots which have changed
   *
   * If the contents of a knot have changed since the last sync,
   * this means that the knot was modified either by the current device,
   * or by another.
   *
   * The editor open on any of these knots checks whether another device has saved it.
   */
  const changed = ref<{ ids: string[] }>({ ids: [] });

  /**
   * In-flight saves from an editor
   *
   * Each save is a JS `Promise`
   */
  const pending = new Set<Promise<unknown>>();

  /**
   * Tracks in-flight saves from the editor
   *
   * Steps:
   * 1. Add the save to the in-flight list (`pending`)
   * 2. When the save succeeds/fails, delete them from the list
   */
  function track(save: Promise<unknown>) {
    pending.add(save);
    save.finally(() => pending.delete(save));
  }

  /**
   * Waits for all in-flight saves to settle (does not matter if it's successful or failed)
   */
  async function settle() {
    await Promise.allSettled(pending);
  }

  /**
   * The (open) editor's save
   *
   * This is exposed in order to save the knot from outside the editor.
   *
   * Note: This is set by the `KnotEditor`
   */
  let openSave: (() => Promise<unknown>) | null = null;
  function setOpenSave(save: (() => Promise<unknown>) | null) {
    openSave = save;
  }

  /**
   * Saves what the editor has not yet saved, also waits for all the in-flight saves.
   * This is used when the app reloads into a new version (see `UpdatePrompt`)
   *
   * @returns {Promise<void>} Resolves once saved
   *                          For failed saves:
   *                          + The save is kept in the outbox, or
   *                          + It shows "Couldn't save" in the editor
   */
  async function saveOpen(): Promise<void> {
    await openSave?.().catch(() => {});
    await settle();
  }

  /**
   * Applies the answer (response) received from GET `/sync`
   *
   * Note: This request is made by the sync store
   *
   * Steps:
   * 1. Check if the changed attributes row is newer than that of its card.
   *    If so, the new changes will replace the attributes of the card.
   *    Saves from the current device can finish before an older answer is received.
   * 2. For a deleted knot, the corresponding card and its cached content is removed.
   * 3. For a modified knot, the in-memory content cache is invalidated, and must be re-fetched.
   *    This does not include on-device stored knots.
   * 4. A complete answer (`since = 0`) means the response contains ALL cards.
   *    Cards that do not exist in it can be deleted, unless their revision
   *    is newer than the answer's revision.
   *
   * Example case:
   * 1. A card is at row revision 40.
   * 2. The answer has its row at 38, read before this device saved 40
   * 3. The card saves 40 as the correct state
   *
   * @param {SyncResponse} res The GET `/sync` response
   * @param {boolean} full True for a full response (`since = 0`)
   */
  function applySync(res: SyncResponse, full: boolean) {
    const key = masterKey();
    const keep = full ? cards.value.filter((c) => c.revision > res.revision) : cards.value;
    const byId = new Map(keep.map((c) => [c.id, c]));
    if (full) unreadableIds.clear();
    for (const row of res.knot_attributes) {
      const card = byId.get(row.knot_id);
      if (card && card.revision >= row.revision) continue;
      try {
        byId.set(row.knot_id, {
          ...decryptAttributes(row, key),
          id: row.knot_id,
          updatedAt: Date.parse(row.updated_at),
          revision: row.revision,
        });
        unreadableIds.delete(row.knot_id);
      } catch {
        unreadableIds.add(row.knot_id);
      }
    }
    for (const id of res.deleted) {
      byId.delete(id);
      opened.delete(id);
      unreadableIds.delete(id);
    }
    if (res.deleted.length) void deleteCachedKnots(res.deleted);
    for (const id of res.knots) opened.delete(id);
    if (res.knots.length) changed.value = { ids: res.knots };
    cards.value = [...byId.values()];
    unreadable.value = unreadableIds.size;
    loaded.value = true;
  }

  /**
   * Adds a card, or replaces the one with a matching ID
   *
   * Without a `revision`, the card retains the existing one
   * i.e. when its attributes row has not been changed
   *
   * @param {KnotCardData} card The knot card (`revision` is optional)
   */
  function upsertCard(card: Omit<KnotCardData, "revision"> & { revision?: number }) {
    const i = cards.value.findIndex((c) => c.id === card.id);
    const revision = card.revision ?? cards.value[i]?.revision ?? 0;
    if (i >= 0) cards.value[i] = { ...card, revision };
    else cards.value.push({ ...card, revision });
  }

  /**
   * Changes a card's metadata, and then saves it.
   *
   * Steps:
   * 1. Update the card state/UI immediately for the visual change
   * 2. Save its attributes (PUT request), including the existing title and preview
   * 3. Update the opened copy's meta, so its editor does not save the old values back
   * 4. If the save operation keeps failing, put the old values back and throw
   *
   * @param {KnotCardData} card The card to change
   * @param {KnotMeta} meta The new values
   * @returns {Promise<void>} Resolves once saved
   * @throws {Error} If saving fails
   */
  async function saveMeta(card: KnotCardData, meta: KnotMeta): Promise<void> {
    const previous = metaOf(card);
    Object.assign(card, metaOf(meta));
    try {
      const json = JSON.stringify({
        ...metaOf(card),
        title: card.title,
        preview: card.preview,
        cover: card.cover,
      });
      const { data, iv } = seal(json, masterKey(), "knot_attributes");
      /**
       * Offline mode
       *
       * The change will wait in the outbox. The card will
       * also show the changes.
       */
      await useOutboxStore().write({
        kind: "attrs",
        targetId: card.id,
        create: false,
        body: { data, data_iv: iv },
      });
      const hit = opened.get(card.id);
      /* Prevent an editor from saving stale metadata */
      if (hit) hit.initial.meta = metaOf(meta);
    } catch (e) {
      Object.assign(card, previous);
      throw e;
    }
  }

  /**
   * Makes a new knot without the editor (e.g. demo knots created for new users)
   *
   * Steps:
   * 1. A fresh knot key is used to seal the content and the title
   * 2. The master key is used to wrap the knot key
   * 3. Create the knot, then its attributes.
   *    Both are sent to the outbox to be written in the server.
   * 4. Its card is generated
   *
   * Note: The knot has a temporary local ID when it's in the outbox
   *
   * @param {string} markdown The knot's Markdown
   * @param {KnotMeta} meta The knot's metadata
   * @param {KnotCover | null} [cover] Its cover image
   * @returns {Promise<string>} The knot's ID
   *                            (local ID if not saved, actual ID if it was)
   * @throws {Error} If the server refuses it
   */
  async function createKnot(
    markdown: string,
    meta: KnotMeta,
    cover: KnotCover | null = null,
  ): Promise<string> {
    const key = masterKey();
    const knotKey = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
    const content = seal(markdown, knotKey, "content");
    const title = seal(titleOf(markdown), knotKey, "title");
    const wrapped = seal(knotKey, key, "knot_key");
    const outbox = useOutboxStore();
    const localId = newLocalId();
    const made = await outbox.write<Knot>({
      kind: "knot",
      targetId: localId,
      create: true,
      body: {
        encrypted_content: content.data,
        encrypted_content_iv: content.iv,
        encrypted_title: title.data,
        encrypted_title_iv: title.iv,
        wrapped_knot_key: wrapped.data,
        wrapped_knot_key_iv: wrapped.iv,
        blob_ids: knotBlobIds(markdown, cover),
      },
    });

    /**
     * The knot and its attributes are queued
     *
     * The knot will have its local ID until the server saves them
     * and responds back with its actual ID.
     */

    const id = made.sent ? made.response.id : localId;
    const attrs = {
      ...metaOf(meta),
      title: titleOf(markdown),
      preview: previewOf(markdown),
      cover,
    };
    const sealed = seal(JSON.stringify(attrs), key, "knot_attributes");
    const written = await outbox.write<KnotAttributesWriteResult>({
      kind: "attrs",
      targetId: id,
      create: true,
      body: { data: sealed.data, data_iv: sealed.iv },
    });
    upsertCard({
      ...attrs,
      id,
      updatedAt: Date.now(),
      revision: written.sent ? written.response.revision : undefined,
    });
    return id;
  }

  /**
   * Opened knots (decrypted)
   *
   * See the notes for `openedSize` for more details.
   */
  const opened = new LRUCache<string, OpenedKnot>({ max: OPENED_MAX });
  const inflight = new Map<string, Promise<OpenedKnot>>();

  /**
   * Fetches a knot and its attributes, and then decrypts them.
   *
   * Steps:
   * 1. A knot made offline (local ID) is read from the outbox.
   * 2. Any other knot is fetched from the server, and a copy is kept on the device.
   * 3. If the server can't be reached, read the outbox, or else the local copy.
   *
   * Without the server, the metadata comes from the knot's card.
   *
   * Example: offline after a restart, a knot opened yesterday opens from its local copy.
   *
   * @param {string} id The knot's ID
   * @returns {Promise<OpenedKnot>} Its Markdown, and what the editor needs to save it
   * @throws {NotOnDeviceError} Offline, for a knot this device never opened/saved
   * @throws {Error} If the knot can't be fetched or decrypted
   */
  async function fetchKnot(id: string): Promise<OpenedKnot> {
    const key = masterKey();
    const fromCard = (knot: Knot) => {
      const knotKey = unwrapKnotKey(knot, key);
      const card = cards.value.find((c) => c.id === id);
      const meta = card ? metaOf(card) : null;
      const initial = { doc: knot, knotKey, meta, cover: card?.cover ?? null };
      return { markdown: decryptContent(knot, knotKey), initial };
    };
    // A knot made offline: from its waiting create, with the meta its card has
    if (isLocalId(id)) return fromCard(await useOutboxStore().localKnot(id));
    let knot: Knot;
    let attrs: KnotAttributesRow | null;
    try {
      [knot, attrs] = await Promise.all([
        api.get<Knot>(`/knot/${id}`),
        api.get<KnotAttributesRow>(`/knot/${id}/attr`).catch(() => null), // may not exist yet
      ]);
    } catch (e) {
      if (!unreachable(e)) throw e;
      // Offline: an edit waiting in the outbox, else the copy kept on the device
      const waiting = await useOutboxStore()
        .localKnot(id)
        .catch(() => null);
      const kept = waiting ?? (await getCachedKnot(id));
      if (!kept) throw new NotOnDeviceError(`Knot ${id} isn't kept on this device`);
      return fromCard(kept);
    }
    void putCachedKnot(knot);
    const knotKey = unwrapKnotKey(knot, key);
    const data = attrs ? decryptAttributes(attrs, key) : null;
    const meta: KnotMeta | null = data ? metaOf(data) : null;
    return {
      markdown: decryptContent(knot, knotKey),
      initial: { doc: knot, knotKey, meta, cover: data?.cover ?? null },
    };
  }

  /**
   * Fetches and decrypts a knot once, and caches it in memory (see `openedSize`).
   *
   * Steps:
   * 1. If the knot is already opened (in memory), return the cached knot.
   * 2. If a fetch for this knot is already running (`inflight`), return that same
   *    promise, instead of starting a second fetch.
   * 3. Otherwise, start a fetch (`fetchKnot`).
   *    Only when it succeeds, keep the result in memory.
   *    If it fails, do not keep in memory yet.
   *
   * Example case:
   * 1. Hovering a card starts a fetch for the knot contents
   * 2. The user clicks the card before the fetch ends
   * 3. The editor waits for the same fetch, and the knot is fetched only once
   *
   * @param {string} id The knot's ID
   * @returns {Promise<OpenedKnot>} The opened knot
   */
  function prefetch(id: string): Promise<OpenedKnot> {
    const hit = opened.get(id);
    if (hit) return Promise.resolve(hit);
    let p = inflight.get(id);
    if (!p) {
      p = fetchKnot(id)
        .then((k) => (opened.set(id, k), k))
        .finally(() => inflight.delete(id));
      inflight.set(id, p);
    }
    return p;
  }

  /**
   * Deletes knots, i.e. puts them in the trash.
   *
   * @param {string[]} ids The knots' IDs
   * @returns {Promise<number>} How many could not be deleted
   */
  async function deleteKnots(ids: string[]): Promise<number> {
    /**
     * If offline, the delete operation waits in the outbox
     * but the card still moves to the trash anyway
     */
    const outbox = useOutboxStore();
    const results = await Promise.allSettled(
      ids.map((id) => outbox.write({ kind: "delete", targetId: id })),
    );
    const deleted = new Set(ids.filter((_, i) => results[i]!.status === "fulfilled"));
    cards.value = cards.value.filter((c) => !deleted.has(c.id));
    deleted.forEach((id) => opened.delete(id));
    return ids.length - deleted.size;
  }

  /**
   * Load the trash
   *
   * Knots in the trash must retain their pre-delete attributes.
   *
   * Note: Unreadable/undecryptable knots are not included
   *
   * @returns {Promise<KnotCardData[]>} The deleted knots, last deleted first
   */
  async function loadTrash(): Promise<KnotCardData[]> {
    const key = masterKey();
    const rows = await api.get<KnotAttributesRow[]>("/knot/trash");
    return rows.flatMap((row) => {
      try {
        return [
          {
            ...decryptAttributes(row, key),
            id: row.knot_id,
            updatedAt: Date.parse(row.updated_at),
            revision: row.revision,
          },
        ];
      } catch {
        /* unreadable/undecryptable knots */
        return [];
      }
    });
  }

  /**
   * Takes a knot out of the trash
   * The server's response puts its card back on the index.
   *
   * @param {string} id The knot's ID
   * @returns {Promise<void>} Resolves if the knot has been restored
   * @throws {Error} If the request fails
   */
  async function restoreKnot(id: string): Promise<void> {
    const res = await api.post<{ revision: number; knot_attributes: KnotAttributesRow | null }>(
      `/knot/${id}/restore`,
      undefined,
    );
    const rows = res.knot_attributes ? [res.knot_attributes] : [];
    applySync(
      {
        revision: res.revision,
        knot_attributes: rows,
        knots: [],
        deleted: [],
        user_attributes: null,
      },
      false,
    );
    useSyncStore().noteRevision(res.revision);
  }

  /**
   * The knot that is being opened/closed
   *
   * This is to keep track of the card <--> editor transition
   */
  const activeId = ref<string | null>(null);

  /**
   * When the server saves (creates) a knot that was made offline,
   * the knot card and its opened copy replaces its temporary ID with
   * the knot's actual ID provided by the server.
   *
   * @param {string} localId The ID it had here
   * @param {Knot} knot The knot the server made
   */
  function rename(localId: string, knot: Knot) {
    const card = cards.value.find((c) => c.id === localId);
    if (card) card.id = knot.id;
    const hit = opened.get(localId);
    if (hit) {
      opened.delete(localId);
      opened.set(knot.id, { ...hit, initial: { ...hit.initial, doc: knot } });
    }
  }

  /* Gets the knot by ID from the cache */
  const cached = (id: string) => opened.get(id);

  /* Drops the opened copy (cache invalidation), so the next `open` fetches the knot again */
  const forget = (id: string) => opened.delete(id);

  /**
   * The editor has saved the knot
   *
   * The save occurs in:
   * + Memory (decrypted form)
   * + On-device (encrypted form)
   *
   * Notes:
   * + This does not touch the outbox
   * + If a local ID is provided, the on-device copy is skipped
   */
  function remember(id: string, knot: OpenedKnot) {
    opened.set(id, knot);
    if (!isLocalId(id)) void putCachedKnot(knot.initial.doc);
  }

  function clear() {
    activeId.value = null;
    cards.value = [];
    loaded.value = false;
    unreadable.value = 0;
    unreadableIds.clear();
    changed.value = { ids: [] };
    opened.clear();
    inflight.clear();
  }

  return {
    cards,
    loaded,
    unreadable,
    changed,
    activeId,
    settle,
    setOpenSave,
    saveOpen,
    applySync,
    upsertCard,
    createKnot,
    track,
    saveMeta,
    deleteKnots,
    loadTrash,
    restoreKnot,
    prefetch,
    cached,
    forget,
    remember,
    rename,
    clear,
  };
});
