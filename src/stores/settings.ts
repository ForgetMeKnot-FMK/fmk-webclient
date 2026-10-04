import { useLocalStorage, useMediaQuery } from "@vueuse/core";
import { defineStore } from "pinia";
import { computed } from "vue";

// User preferences, kept per device in localStorage (not synced: user_attributes holds only
// knot data). A preference the user never set is not stored: its default then follows the
// device, instead of freezing whatever the default was on first visit.

// Read "true"/"false"; anything else (absent, malformed) means "not set"
const booleanOrUnset = {
  read: (v: string) => (v === "true" ? true : v === "false" ? false : null),
  write: (v: boolean | null) => String(v),
};

export const useSettingsStore = defineStore("settings", () => {
  // Touch devices (phones, tablets): on-screen keyboards bypass Vim's key handling and have
  // no Escape key, so the plain editor starts in VS Code mode there
  const touch = useMediaQuery("(pointer: coarse)");

  // --- Plain editor: Vim keybindings (true) or VS Code (false) ---
  const plainEditorVimStored = useLocalStorage<boolean | null>("plainEditorVim", null, {
    serializer: booleanOrUnset,
    writeDefaults: false,
  });
  const plainEditorVim = computed({
    get: () => plainEditorVimStored.value ?? !touch.value,
    // Only an actual switch is stored: re-picking the current mode keeps following the default
    set: (vim: boolean) => vim !== plainEditorVim.value && (plainEditorVimStored.value = vim),
  });

  // --- Preferred editor: the last one used (rich or plain); new knots open in it ---
  const preferredEditor = useLocalStorage<"rich" | "plain">("preferredEditor", "rich", {
    // Anything else stored (malformed) falls back to the default
    serializer: { read: (v) => (v === "plain" ? "plain" : "rich"), write: String },
    writeDefaults: false,
  });

  return { plainEditorVim, preferredEditor };
});
