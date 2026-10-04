import type { AutosaveInitial } from "@/composables/useAutosave";
import { api } from "@/lib/FMK/api";
import {
  decryptAttributes,
  decryptContent,
  seal,
  unwrapKnotKey,
  type KnotAttributesData,
  type KnotAttributesRow,
  metaOf,
  type KnotMeta,
} from "@/lib/FMK/crypto";
import { useSessionStore } from "@/stores/session";
import { useSyncStore, type SyncResponse } from "@/stores/sync";
import type { Knot } from "@/types/globals";
import { defineStore } from "pinia";
import { ref } from "vue";

// `revision`: of the attributes row the card came from (0 if unknown); an older row is ignored
export type KnotCardData = KnotAttributesData & { id: string; updatedAt: number; revision: number };
export type OpenedKnot = { markdown: string; initial: AutosaveInitial };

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

  /*
  Applies a GET /sync answer (from the sync store).

  1. Each changed attributes row replaces its card, unless the card is from a
     newer row. A save of this device can finish before an older answer comes.
  2. Deleted knots lose their card and their cached content.
  3. Knots whose content changed lose their cached content. They are fetched
     again when opened.
  4. A full answer (`since=0`) has every card. Cards that are not in it are
     dropped, unless they were saved after it was read.

  Example: a card is at row revision 40. The answer has its row at 38, read
  before this device saved 40. The card keeps 40.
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
    cards.value = [...byId.values()];
    unreadable.value = unreadableIds.size;
    loaded.value = true;
  }

  // Without a `revision`, the card keeps the one it has (its attributes row didn't change)
  function upsertCard(card: Omit<KnotCardData, "revision"> & { revision?: number }) {
    const i = cards.value.findIndex((c) => c.id === card.id);
    const revision = card.revision ?? cards.value[i]?.revision ?? 0;
    if (i >= 0) cards.value[i] = { ...card, revision };
    else cards.value.push({ ...card, revision });
  }

  // Pin/color change from the index: update locally, save, revert on failure
  async function saveMeta(card: KnotCardData, meta: KnotMeta) {
    const previous = metaOf(card);
    Object.assign(card, metaOf(meta));
    try {
      const json = JSON.stringify({ ...metaOf(card), title: card.title, preview: card.preview });
      const { data, iv } = seal(json, masterKey(), "knot_attributes");
      const row = await api.put<KnotAttributesRow>(`/knot/${card.id}/attr`, { data, data_iv: iv });
      card.revision = row.revision;
      useSyncStore().noteRevision(row.revision);
      const hit = opened.get(card.id);
      if (hit) hit.initial.meta = metaOf(meta); // keep a prefetched editor from saving stale meta
    } catch (e) {
      Object.assign(card, previous);
      throw e;
    }
  }

  // --- Opened knots (decrypted content), for instant opening ---
  const opened = new Map<string, OpenedKnot>();
  const inflight = new Map<string, Promise<OpenedKnot>>();

  async function fetchKnot(id: string): Promise<OpenedKnot> {
    const key = masterKey();
    const [knot, attrs] = await Promise.all([
      api.get<Knot>(`/knot/${id}`),
      api.get<KnotAttributesRow>(`/knot/${id}/attr`).catch(() => null), // may not exist yet
    ]);
    const knotKey = unwrapKnotKey(knot, key);
    let meta: KnotMeta | null = null;
    if (attrs) meta = metaOf(decryptAttributes(attrs, key));
    return { markdown: decryptContent(knot, knotKey), initial: { doc: knot, knotKey, meta } };
  }

  // Fetch + decrypt once; concurrent callers share the same request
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

  // Delete several knots; returns how many failed (those stay in the list)
  async function deleteKnots(ids: string[]) {
    const results = await Promise.allSettled(
      ids.map((id) => api.delete<{ revision: number }>(`/knot/${id}`)),
    );
    const deleted = new Set(ids.filter((_, i) => results[i]!.status === "fulfilled"));
    // Lowest first: deletes that ran side by side got one revision each, so none needs a pull
    results
      .flatMap((r) => (r.status === "fulfilled" ? [r.value.revision] : []))
      .sort((a, b) => a - b)
      .forEach(useSyncStore().noteRevision);
    cards.value = cards.value.filter((c) => !deleted.has(c.id));
    deleted.forEach((id) => opened.delete(id));
    return ids.length - deleted.size;
  }

  // --- Trash: deleted knots, from the server (not kept here) ---
  async function loadTrash() {
    const key = masterKey();
    const rows = await api.get<KnotAttributesRow[]>("/knot/trash");
    return rows.flatMap((row) => {
      try {
        return [{ ...decryptAttributes(row, key), id: row.knot_id, updatedAt: Date.parse(row.updated_at), revision: row.revision }];
      } catch {
        return []; // unreadable: left out, like on the index
      }
    });
  }

  // Takes a knot out of the trash; its card comes back on the index
  async function restoreKnot(id: string) {
    const res = await api.post<{ revision: number; knot_attributes: KnotAttributesRow | null }>(
      `/knot/${id}/restore`,
      undefined,
    );
    const rows = res.knot_attributes ? [res.knot_attributes] : [];
    applySync({ revision: res.revision, knot_attributes: rows, knots: [], deleted: [], user_attributes: null }, false);
    useSyncStore().noteRevision(res.revision);
  }

  // The knot being opened/closed: only its card takes part in the card ↔ editor transition
  const activeId = ref<string | null>(null);

  const cached = (id: string) => opened.get(id);
  const remember = (id: string, knot: OpenedKnot) => opened.set(id, knot);

  function clear() {
    activeId.value = null;
    cards.value = [];
    loaded.value = false;
    unreadable.value = 0;
    unreadableIds.clear();
    opened.clear();
    inflight.clear();
  }

  return {
    cards,
    loaded,
    unreadable,
    activeId,
    settle,
    applySync,
    upsertCard,
    track,
    saveMeta,
    deleteKnots,
    loadTrash,
    restoreKnot,
    prefetch,
    cached,
    remember,
    clear,
  };
});
