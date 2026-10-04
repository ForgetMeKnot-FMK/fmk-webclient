import { api } from "@/lib/FMK/api";
import type { KnotAttributesRow, UserAttributesRow } from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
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

/*
Keeps this device up to date with the user's other devices.

The server adds 1 to the user's revision on every write. This store keeps the
revision this device has seen, and asks the server what changed after it.
*/
export const useSyncStore = defineStore("sync", () => {
  const session = useSessionStore();

  // The user's revision this device is up to date with; null until the first pull
  const revision = ref<number | null>(null);

  let running: Promise<void> | null = null;
  let again = false;

  async function pullOnce() {
    const since = revision.value;
    const knots = useKnotsStore();
    // Let saves from a closed editor land first, so the answer already has them
    await knots.settle();
    const res = await api.get<SyncResponse>(`/sync?since=${since ?? 0}`);
    const full = since === null;
    knots.applySync(res, full);
    useUserAttributesStore().applySync(res.user_attributes, full);
    revision.value = Math.max(revision.value ?? 0, res.revision);
  }

  /*
  Gets what changed since the last pull, and applies it.

  1. The first pull asks for everything (`since=0`). It loads the index.
  2. Later pulls ask only for what changed.
  3. A call made while a pull runs waits for it, and one more pull runs after
     it. So changes made during a pull are not missed.

  Example: the device is at revision 41. A phone saves two knots (42, 43).
  The pull gets both rows and moves to 43.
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

  /*
  Called with the revision a write of this device got back.

  1. Exactly the next revision: nothing else happened in between. Just move to
     it.
  2. Higher than that: another device wrote in between. Pull.
  3. Not higher (an older answer that came in late): nothing to do.

  Example: the device is at 41. A save returns 42: move to 42. The next save
  returns 45: another device wrote 43 and 44, so pull.
  */
  function noteRevision(r: number) {
    const current = revision.value;
    if (current === null || r <= current) return;
    if (r === current + 1) revision.value = r;
    else pull().catch(() => {}); // tried again on the next focus
  }

  // Coming back to the tab: catch up with the other devices
  function refresh() {
    if (revision.value === null || !session.isLoggedIn) return;
    pull().catch(() => {});
  }
  useEventListener(window, "focus", refresh);
  useEventListener(document, "visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });

  function clear() {
    revision.value = null;
    again = false;
  }

  return { revision, pull, noteRevision, clear };
});
