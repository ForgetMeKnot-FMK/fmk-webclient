import { useLocalStorage, useMediaQuery } from "@vueuse/core";
import { defineStore } from "pinia";
import { computed } from "vue";

// User preferences, kept per device in localStorage (not synced, unlike the user attributes:
// labels, categories and the theme). A preference the user never set is not stored: its default
// then follows the device, instead of freezing whatever the default was on first visit.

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

  // --- Plain editor: line numbers (and the fold markers) in a gutter on the left ---
  const plainEditorLineNumbers = useLocalStorage<boolean>("plainEditorLineNumbers", true, {
    // Anything else stored (malformed) falls back to the default
    serializer: { read: (v) => v !== "false", write: String },
    writeDefaults: false,
  });

  // --- Checklists: knots whose "N checked items" fold is closed, by knot id ---
  const checkedFolded = useLocalStorage<Record<string, boolean>>("checkedFolded", {}, {
    writeDefaults: false,
  });
  const isFolded = (knotId: string) => !!checkedFolded.value[knotId];
  function toggleFolded(knotId: string) {
    const next = { ...checkedFolded.value };
    if (next[knotId]) delete next[knotId];
    else next[knotId] = true;
    checkedFolded.value = next;
  }

  // A knot got its id (a new knot's first save, or a local id swapped for the server's)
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
