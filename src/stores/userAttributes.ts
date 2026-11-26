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

/**
 **************************************************************************************************
 **************************************** User Attributes *****************************************
 **************************************************************************************************
 *
 * User attributes are stored as an encrypted blob of some arbitrary JSON in the server,
 * and it's shared across all devices for each user.
 *
 * The purpose of these attributes is to store user-defined values, such as labels and
 * categories (for knots), and also some config settings if needed.
 *
 * These are filled in here by the sync store, local cache, or the current device's saves,
 * and are in decrypted form in memory only. It is to be cleared on logout.
 */
export const useUserAttributesStore = defineStore("userAttributes", () => {
  const session = useSessionStore();

  function masterKey() {
    if (!session.masterKey) throw new Error("No master key");
    return session.masterKey;
  }

  const data = ref<UserAttributesData>(emptyUserAttributes());

  /**
   * The revision of the user attributes row (when it was last written),
   * null when there is no row
   */
  const revision = ref<number | null>(null);

  /**
   * Takes in an entry (row) from the server, and applies it to the local state.
   *
   * It will not apply it unless the revision is newer than the current one.
   */
  function applyRow(row: UserAttributesRow) {
    if (revision.value !== null && row.revision <= revision.value) return;
    data.value = decryptUserAttributes(row, masterKey());
    revision.value = row.revision;
  }

  /**
   * From the response received for a GET `/sync` request to the server,
   * apply the entry (row) to the local state.
   *
   * Notes:
   * + When `row` is `null`:
   *    - If it was a full pull (`full=true`), it means the user has no row.
   *    - If it was NOT a full pull (`full=false`), it means nothing has changed.
   * + Otherwise, we apply the row (with a revision check).
   */
  function applySync(row: UserAttributesRow | null, full: boolean) {
    if (row) applyRow(row);
    else if (full) clear();
  }

  /**
   * Changes the user attributes, and then saves them.
   * The `change` function edits the data in-place.
   *
   * Steps:
   * 1. Run `change` on a copy of the data, and send it to the server.
   *    If there is no row yet, we make a POST request.
   *    Otherwise, we make a PUT request, adding in the revision value, i.e.
   *    the revision the edit is based on.
   * 2. If another device saved first, the server answers with a 409 (Conflict).
   *    A PUT request's 409 response will contain the current row.
   *    A POST request's 409 means a row already exists, so we need to fetch it.
   * 3. Take that row, and go back to step 1. This time, `change` runs again on
   *    the newer data, so the changes of both devices are kept.
   * 4. We give up after 3 failed tries (see `MAX_TRIES`).
   *
   * Example:
   * 1. This device has revision 41 and adds the label "work".
   * 2. A phone already saved revision 42 with the label "home".
   * 3. The PUT request gets 409 with the row at revision 42.
   * 4. Now, `change` adds the "work" label to it, so the next PUT request works.
   * 5. Both labels are now part of the user attributes.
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

        /* We update `data` from our request, and `revision` from the response */
        data.value = next;
        revision.value = row.revision;
        useSyncStore().noteRevision(row.revision);

        /* Store the user attributes on-device as well */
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

  /**
   * At start, the user attributes kept on-device (lib/indexCache.ts) are loaded,
   * until the first sync brings in the fresh version.
   *
   * If the user attributes cannot be decrypted from the local cache,
   * it means the data is either corrupted or belongs to another account,
   * so we rely on the sync to bring in the actual copy of the attributes.
   */
  async function loadCached() {
    const row = await loadCachedUserAttributes();
    try {
      if (row && session.masterKey) applyRow(row);
    } catch {
      /* Undecryptable */
    }
  }

  function clear() {
    data.value = emptyUserAttributes();
    revision.value = null;
  }

  return { data, revision, applySync, update, loadCached, clear };
});
