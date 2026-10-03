import type { AutosaveInitial } from "@/composables/useAutosave";
import { apiDelete, apiGet, apiPut, KNOT_URL } from "@/lib/FMK/api";
import {
  decryptAttributes,
  decryptContent,
  seal,
  unwrapKnotKey,
  type KnotAttributesData,
  type KnotAttributesRow,
  type KnotMeta,
} from "@/lib/FMK/crypto";
import { useSessionStore } from "@/stores/session";
import type { Knot } from "@/types/globals";
import { defineStore } from "pinia";
import { ref } from "vue";

export type KnotCardData = KnotAttributesData & { id: string; updatedAt: number };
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

  // Saves still in flight from an editor that was just left
  const pending = new Set<Promise<unknown>>();
  function track(save: Promise<unknown>) {
    pending.add(save);
    save.finally(() => pending.delete(save));
  }

  async function loadIndex() {
    const key = masterKey();
    // Otherwise the list could be read before those saves land, and overwrite their cards
    await Promise.allSettled([...pending]);
    const rows = await apiGet<KnotAttributesRow[]>(`${KNOT_URL}/attr`);
    const next: KnotCardData[] = [];
    let bad = 0;
    for (const row of rows) {
      try {
        next.push({ ...decryptAttributes(row, key), id: row.knot_id, updatedAt: Date.parse(row.updated_at) });
      } catch {
        bad++;
      }
    }
    cards.value = next;
    unreadable.value = bad;
    loaded.value = true;
  }

  function upsertCard(card: KnotCardData) {
    const i = cards.value.findIndex((c) => c.id === card.id);
    if (i >= 0) cards.value[i] = card;
    else cards.value.push(card);
  }

  // Pin/color change from the index: update locally, save, revert on failure
  async function saveMeta(card: KnotCardData, meta: KnotMeta) {
    const previous: KnotMeta = { color: card.color, pinned: card.pinned, pinOrder: card.pinOrder };
    Object.assign(card, meta);
    try {
      const { color, pinned, pinOrder, title, preview } = card;
      const { data, iv } = seal(JSON.stringify({ color, pinned, pinOrder, title, preview }), masterKey(), "knot_attributes");
      await apiPut(`${KNOT_URL}/${card.id}/attr`, { data, data_iv: iv });
      const hit = opened.get(card.id);
      if (hit) hit.initial.meta = { ...meta }; // keep a prefetched editor from saving stale meta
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
      apiGet<Knot>(`${KNOT_URL}/${id}`),
      apiGet<KnotAttributesRow>(`${KNOT_URL}/${id}/attr`).catch(() => null), // may not exist yet
    ]);
    const knotKey = unwrapKnotKey(knot, key);
    let meta: KnotMeta | null = null;
    if (attrs) {
      const { color, pinned, pinOrder } = decryptAttributes(attrs, key);
      meta = { color, pinned, pinOrder };
    }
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
    const results = await Promise.allSettled(ids.map((id) => apiDelete(`${KNOT_URL}/${id}`)));
    const deleted = new Set(ids.filter((_, i) => results[i]!.status === "fulfilled"));
    cards.value = cards.value.filter((c) => !deleted.has(c.id));
    deleted.forEach((id) => opened.delete(id));
    return ids.length - deleted.size;
  }

  const cached = (id: string) => opened.get(id);
  const remember = (id: string, knot: OpenedKnot) => opened.set(id, knot);

  function clear() {
    cards.value = [];
    loaded.value = false;
    unreadable.value = 0;
    opened.clear();
    inflight.clear();
  }

  return {
    cards,
    loaded,
    unreadable,
    loadIndex,
    upsertCard,
    track,
    saveMeta,
    deleteKnots,
    prefetch,
    cached,
    remember,
    clear,
  };
});
