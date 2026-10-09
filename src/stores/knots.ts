import type { AutosaveInitial } from "@/composables/useAutosave";
import { api } from "@/lib/FMK/api";
import {
  decryptAttributes,
  decryptContent,
  previewOf,
  seal,
  titleOf,
  unwrapKnotKey,
  type KnotAttributesData,
  type KnotAttributesRow,
  type KnotCover,
  metaOf,
  type KnotMeta,
} from "@/lib/FMK/crypto";
import {
  isLocalId,
  newLocalId,
  useOutboxStore,
  type KnotAttributesWriteResult,
} from "@/stores/outbox";
import { useSessionStore } from "@/stores/session";
import { useSyncStore, type SyncResponse } from "@/stores/sync";
import type { Knot } from "@/types/globals";
import { knotBlobIds } from "@/lib/knotImages";
import { LRUCache } from "lru-cache";
import sodium from "libsodium-wrappers-sumo";
import { defineStore } from "pinia";
import { ref } from "vue";

// `revision`: of the attributes row the card came from (0 if unknown); an older row is ignored
export type KnotCardData = KnotAttributesData & { id: string; updatedAt: number; revision: number };
export type OpenedKnot = { markdown: string; initial: AutosaveInitial };

// Size of the opened-knots cache: VITE_OPENED_KNOTS_CACHE_SIZE, or 20 when unset or not a
// whole number above 0
const openedSize = Math.floor(Number(import.meta.env.VITE_OPENED_KNOTS_CACHE_SIZE));
const OPENED_MAX = openedSize > 0 ? openedSize : 20;

// In-memory only: decrypted data never touches storage and is cleared on logout
export const useKnotsStore = defineStore("knots", () => {
  const session = useSessionStore();

  function masterKey() {
    if (!session.masterKey) throw new Error("No master key");
    return session.masterKey;
  }

  // --- Index cards (decrypted knot_attributes) ---
  const cards = ref<KnotCardData[]>([]);
  const loaded = ref(false);
  const unreadable = ref(0);
  const unreadableIds = new Set<string>();
  // The knots whose content the last sync found changed (by this or another device). An editor
  // open on one of them checks whether another device saved it
  const changed = ref<{ ids: string[] }>({ ids: [] });

  // Saves still in flight from an editor that was just left
  const pending = new Set<Promise<unknown>>();
  function track(save: Promise<unknown>) {
    pending.add(save);
    save.finally(() => pending.delete(save));
  }

  // Waits for those saves (the sync store reads after them)
  async function settle() {
    await Promise.allSettled(pending);
  }

  // The open editor's save (set by KnotEditor while it is mounted), for saving from outside it
  let openSave: (() => Promise<unknown>) | null = null;
  function setOpenSave(save: (() => Promise<unknown>) | null) {
    openSave = save;
  }

  /**
   * Saves what the open editor hasn't saved yet, and waits for every save in flight. Used
   * before the app reloads into a new version (UpdatePrompt).
   *
   * @returns {Promise<void>} Resolves once saved (a failed save is kept by the outbox, or
   *   shows "Couldn't save, came loose" in the editor)
   */
  async function saveOpen() {
    await openSave?.().catch(() => {});
    await settle();
  }

  /**
   * Applies a GET /sync answer (from the sync store).
   *
   * 1. Each changed attributes row replaces its card, unless the card is from a
   *    newer row. A save of this device can finish before an older answer comes.
   * 2. Deleted knots lose their card and their cached content.
   * 3. Knots whose content changed lose their cached content. They are fetched
   *    again when opened.
   * 4. A full answer (`since=0`) has every card. Cards that are not in it are
   *    dropped, unless they were saved after it was read.
   *
   * Example: a card is at row revision 40. The answer has its row at 38, read
   * before this device saved 40. The card keeps 40.
   *
   * @param {SyncResponse} res The GET /sync answer
   * @param {boolean} full True for a full answer (`since=0`): it has every card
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
    for (const id of res.knots) opened.delete(id);
    if (res.knots.length) changed.value = { ids: res.knots };
    cards.value = [...byId.values()];
    unreadable.value = unreadableIds.size;
    loaded.value = true;
  }

  /**
   * Adds a card, or replaces the one with the same id. Without a `revision`, the
   * card keeps the one it has (its attributes row didn't change).
   *
   * @param {KnotCardData} card The card (its `revision` may be left out)
   */
  function upsertCard(card: Omit<KnotCardData, "revision"> & { revision?: number }) {
    const i = cards.value.findIndex((c) => c.id === card.id);
    const revision = card.revision ?? cards.value[i]?.revision ?? 0;
    if (i >= 0) cards.value[i] = { ...card, revision };
    else cards.value.push({ ...card, revision });
  }

  /**
   * Changes a card's pin, color, order, labels, category or tags, and saves it.
   *
   * 1. Update the card at once, so the change shows.
   * 2. Save its attributes (PUT), with the title and preview it has.
   * 3. Note the answer's revision, and update an opened copy of the knot, so its
   *    editor doesn't save the old values back.
   * 4. If saving fails, put the old values back and throw.
   *
   * @param {KnotCardData} card The card to change
   * @param {KnotMeta} meta The new values
   * @returns {Promise<void>} Resolves once saved
   * @throws {Error} If saving fails
   */
  async function saveMeta(card: KnotCardData, meta: KnotMeta) {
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
      // Offline, the change waits in the outbox, and the card keeps it
      await useOutboxStore().write({
        kind: "attrs",
        knotId: card.id,
        create: false,
        body: { data, data_iv: iv },
      });
      const hit = opened.get(card.id);
      if (hit) hit.initial.meta = metaOf(meta); // keep a prefetched editor from saving stale meta
    } catch (e) {
      Object.assign(card, previous);
      throw e;
    }
  }

  /**
   * Makes a new knot without the editor (the starter knots), as autosave does
   * for a new one.
   *
   * 1. A new knot key seals the content and the title; the master key wraps
   *    the key.
   * 2. Create the knot, then its attributes. Offline, both wait in the outbox
   *    (the knot has a local id until then).
   * 3. Its card goes on the index.
   *
   * @param {string} markdown The knot's Markdown
   * @param {KnotMeta} meta Its pin, color, order, labels, category and tags
   * @param {KnotCover | null} [cover] Its cover (a copy keeps the original's)
   * @returns {Promise<string>} The knot's id (a local one while it waits)
   * @throws {Error} If the server refuses it
   */
  async function createKnot(markdown: string, meta: KnotMeta, cover: KnotCover | null = null) {
    const key = masterKey();
    const knotKey = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
    const content = seal(markdown, knotKey, "content");
    const title = seal(titleOf(markdown), knotKey, "title");
    const wrapped = seal(knotKey, key, "knot_key");
    const outbox = useOutboxStore();
    const localId = newLocalId();
    const made = await outbox.write<Knot>({
      kind: "knot",
      knotId: localId,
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
    // Queued: the knot keeps its local id until the server has it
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
      knotId: id,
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

  // --- Opened knots (decrypted content), for instant opening ---
  // At most OPENED_MAX are kept; the least recently used is dropped first (and fetched again
  // when next opened or hovered)
  const opened = new LRUCache<string, OpenedKnot>({ max: OPENED_MAX });
  const inflight = new Map<string, Promise<OpenedKnot>>();

  /**
   * Fetches a knot and its attributes, and decrypts them.
   *
   * @param {string} id The knot's id
   * @returns {Promise<OpenedKnot>} Its Markdown, and what the editor needs to save it
   * @throws {Error} If the knot can't be fetched or decrypted
   */
  async function fetchKnot(id: string): Promise<OpenedKnot> {
    const key = masterKey();
    // A knot made offline: from its waiting create, with the meta its card has
    if (isLocalId(id)) {
      const knot = await useOutboxStore().localKnot(id);
      const knotKey = unwrapKnotKey(knot, key);
      const card = cards.value.find((c) => c.id === id);
      const initial = {
        doc: knot,
        knotKey,
        meta: card ? metaOf(card) : null,
        cover: card?.cover ?? null,
      };
      return { markdown: decryptContent(knot, knotKey), initial };
    }
    const [knot, attrs] = await Promise.all([
      api.get<Knot>(`/knot/${id}`),
      api.get<KnotAttributesRow>(`/knot/${id}/attr`).catch(() => null), // may not exist yet
    ]);
    const knotKey = unwrapKnotKey(knot, key);
    const data = attrs ? decryptAttributes(attrs, key) : null;
    const meta: KnotMeta | null = data ? metaOf(data) : null;
    return {
      markdown: decryptContent(knot, knotKey),
      initial: { doc: knot, knotKey, meta, cover: data?.cover ?? null },
    };
  }

  /**
   * Fetches and decrypts a knot once, and keeps it (see OPENED_MAX), so opening it
   * is instant. Calls for a knot already on its way share that request.
   *
   * @param {string} id The knot's id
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
   * Deletes knots (they go to the trash). Each one is its own request; those that
   * fail stay on the index.
   *
   * @param {string[]} ids The knots' ids
   * @returns {Promise<number>} How many could not be deleted
   */
  async function deleteKnots(ids: string[]) {
    // Offline, a delete waits in the outbox; its card goes at once either way
    const outbox = useOutboxStore();
    const results = await Promise.allSettled(
      ids.map((id) => outbox.write({ kind: "delete", knotId: id })),
    );
    const deleted = new Set(ids.filter((_, i) => results[i]!.status === "fulfilled"));
    cards.value = cards.value.filter((c) => !deleted.has(c.id));
    deleted.forEach((id) => opened.delete(id));
    return ids.length - deleted.size;
  }

  /**
   * Loads the trash: the attributes of deleted knots, decrypted. Unreadable rows
   * are left out. The list is not kept here.
   *
   * @returns {Promise<KnotCardData[]>} The deleted knots, last deleted first
   */
  async function loadTrash() {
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
        return []; // unreadable: left out, like on the index
      }
    });
  }

  /**
   * Takes a knot out of the trash. The server's answer puts its card back on the
   * index.
   *
   * @param {string} id The knot's id
   * @returns {Promise<void>} Resolves once restored
   * @throws {Error} If the request fails
   */
  async function restoreKnot(id: string) {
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

  // The knot being opened/closed: only its card takes part in the card ↔ editor transition
  const activeId = ref<string | null>(null);

  /**
   * The server created a knot made offline: its card and its opened copy
   * take the server's id.
   *
   * @param {string} localId The id it had here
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

  const cached = (id: string) => opened.get(id);
  // Drops the opened copy, so the next open fetches the knot again
  const forget = (id: string) => opened.delete(id);
  const remember = (id: string, knot: OpenedKnot) => opened.set(id, knot);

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
