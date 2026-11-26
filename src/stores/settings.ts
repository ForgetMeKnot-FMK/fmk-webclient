import { useLocalStorage, useMediaQuery } from "@vueuse/core";
import { defineStore } from "pinia";
import { computed } from "vue";

/**
 **************************************************************************************************
 ********************************** User Settings / Preferences ***********************************
 **************************************************************************************************
 *
 * The user's preferences are kept per-device in localStorage, and are not synced unlike the user
 * attributes. These changes are client-specific, and should not transfer across clients.
 *
 * This can include some settings related to the editor, folded lines in checklists, etc.
 *
 * If a preference has not been set by the user, the default value is used. e.g. Only by enabling
 * Vim mode on a touch-input device can it be set as a preference, otherwise, the default VSC mode
 * will be used for such devices.
 */

/**
 * Helper function to convert "true"/"false" strings to their boolean counterparts,
 * malformed values will resolve to `null`
 */
const booleanOrUnset = {
  read: (v: string) => (v === "true" ? true : v === "false" ? false : null),
  write: (v: boolean | null) => String(v),
};

export const useSettingsStore = defineStore("settings", () => {
  /**
   * For touch-input devices, the on-screen keyboard can bypass Vim's key handling,
   * and have no Escape key, so we set the plain editor to start in VSC mode there.
   */
  const touch = useMediaQuery("(pointer: coarse)");

  /**
   * Whether the plain editor is in Vim mode, or VSC mode
   *
   * By default, VSC mode is used on touch-input devices.
   */
  const plainEditorVimStored = useLocalStorage<boolean | null>("plainEditorVim", null, {
    serializer: booleanOrUnset,
    writeDefaults: false,
  });
  const plainEditorVim = computed({
    get: () => plainEditorVimStored.value ?? !touch.value,
    /**
     * We only store the setting when a switch is made manually, otherwise
     * we keep on following the existing setting or the default
     */
    set: (vim: boolean) => vim !== plainEditorVim.value && (plainEditorVimStored.value = vim),
  });

  /**
   * Which editor the user prefers (rich or plain).
   *
   * Picks the last editor used.
   */
  const preferredEditor = useLocalStorage<"rich" | "plain">("preferredEditor", "rich", {
    /* If the string is malformed (outside of what we expect), we fall back to the default */
    serializer: { read: (v) => (v === "plain" ? "plain" : "rich"), write: String },
    writeDefaults: false,
  });

  /**
   * Whether to show line numbers (and the fold markers) in the plain editor
   */
  const plainEditorLineNumbers = useLocalStorage<boolean>("plainEditorLineNumbers", true, {
    /* If the string is malformed (outside of what we expect), we fall back to the default */
    serializer: { read: (v) => v !== "false", write: String },
    writeDefaults: false,
  });

  /**
   * Whether to fold "checked" items in checklist-type knots with "N checked items".
   *
   * This is stored on a per-knot basis, mapped using the Knot ID.
   */
  const checkedFolded = useLocalStorage<Record<string, boolean>>(
    "checkedFolded",
    {},
    {
      writeDefaults: false,
    },
  );
  const isFolded = (knotId: string) => !!checkedFolded.value[knotId];
  function toggleFolded(knotId: string) {
    const next = { ...checkedFolded.value };
    if (next[knotId]) delete next[knotId];
    else next[knotId] = true;
    checkedFolded.value = next;
  }

  /**
   * Since a knot can have either a local ID that later moves to the server's ID,
   * we need to move the fold setting record to the new mapped key. i.e.
   *
   * `TEMP_ID_FOR_KNOT_A`   => `true`
   *
   * will need to migrate to:
   *
   * `ACTUAL_ID_FOR_KNOT_A` => `true`
   *
   * Note: A knot can also open with no ID at all (a new blank knot).
   * In this case, the key for it is the string "new",
   * until the first save occurs.
   */
  function moveFolded(from: string, to: string) {
    if (!checkedFolded.value[from]) return;
    const next = { ...checkedFolded.value, [to]: true };
    delete next[from];
    checkedFolded.value = next;
  }

  return {
    plainEditorVim,
    preferredEditor,
    plainEditorLineNumbers,
    checkedFolded,
    isFolded,
    toggleFolded,
    moveFolded,
  };
});
