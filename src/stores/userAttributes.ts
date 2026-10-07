import { api, ApiError } from "@/lib/FMK/api";
import {
  decryptUserAttributes,
  emptyUserAttributes,
  encryptUserAttributes,
  type UserAttributesData,
  type UserAttributesRow,
} from "@/lib/FMK/crypto";
import { loadCachedUserAttributes, saveCachedUserAttributes } from "@/lib/indexCache";
import { useSessionStore } from "@/stores/session";
import { useSyncStore } from "@/stores/sync";
import { defineStore } from "pinia";
import { ref } from "vue";

const MAX_TRIES = 3;

// The user's attributes (user_attributes): one encrypted JSON value, shared by all their
// devices. Filled by the sync store. In memory only, and cleared on logout
export const useUserAttributesStore = defineStore("userAttributes", () => {
  const session = useSessionStore();

  function masterKey() {
    if (!session.masterKey) throw new Error("No master key");
    return session.masterKey;
  }

  const data = ref<UserAttributesData>(emptyUserAttributes());
  // Revision of the row `data` came from; null while the user has no row
  const revision = ref<number | null>(null);

  // Takes a row from the server, unless the one held is as new
  function applyRow(row: UserAttributesRow) {
    if (revision.value !== null && row.revision <= revision.value) return;
    data.value = decryptUserAttributes(row, masterKey());
    revision.value = row.revision;
  }

  // From a GET /sync answer. `row` is null when nothing changed; on a full pull it means the
  // user has no row
  function applySync(row: UserAttributesRow | null, full: boolean) {
    if (row) applyRow(row);
    else if (full) clear();
  }

  /**
   * Changes the user attributes and saves them. `change` edits the data in place.
   *
   * 1. Run `change` on a copy of the data, and send it. With no row yet, POST.
   *    Otherwise PUT, with the revision the data came from.
   * 2. If another device saved first, the server answers 409. A PUT's 409 has
   *    the current row. A POST's 409 means a row exists now, so fetch it.
   * 3. Take that row and go back to step 1. `change` runs again on the newer
   *    data, so the changes of both devices are kept.
   * 4. Give up after 3 tries.
   *
   * Example: this device has revision 41 and adds the label "work". A phone
   * already saved revision 42 with the label "home". The PUT gets 409 with
   * revision 42. `change` adds "work" to it, and the next PUT works. Both labels
   * are kept.
   *
   * @param {(data: UserAttributesData) => void} change Edits the data in place
   * @returns {Promise<void>} Resolves once the change is saved
   * @throws {Error} After 3 conflicts in a row, or when a request fails
   */
  async function update(change: (data: UserAttributesData) => void) {
    for (let tries = 0; tries < MAX_TRIES; tries++) {
      const next = JSON.parse(JSON.stringify(data.value)) as UserAttributesData;
      change(next);
      const body = encryptUserAttributes(next, masterKey());
      const base = revision.value;
      try {
        type Written = { revision: number; updated_at: string };
        const row =
          base === null
            ? await api.post<Written>("/user/attr", body)
            : await api.put<Written>("/user/attr", { ...body, revision: base });
        // The answer has only the revision: the data is what was sent
        data.value = next;
        revision.value = row.revision;
        useSyncStore().noteRevision(row.revision);
        // Kept on the device too: a restart shows it before the next sync
        await saveCachedUserAttributes({ user_id: "", ...body, key_version: 1, ...row });
        return;
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 409) throw e;
        applyRow(
          base === null
            ? await api.get<UserAttributesRow>("/user/attr")
            : (e.body as UserAttributesRow),
        );
      }
    }
    throw new Error("Couldn't save the user attributes: other devices kept saving first");
  }

  // At start: the row kept on the device (lib/indexCache.ts), until the first sync brings a newer
  // one. A row this key can't read (another account's) is left to the sync
  async function loadCached() {
    const row = await loadCachedUserAttributes();
    try {
      if (row && session.masterKey) applyRow(row);
    } catch {
      // Not readable with this key
    }
  }

  function clear() {
    data.value = emptyUserAttributes();
    revision.value = null;
  }

  return { data, revision, applySync, update, loadCached, clear };
});
