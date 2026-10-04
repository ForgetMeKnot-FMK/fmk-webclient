<script setup lang="ts">
import { markdown } from "@codemirror/lang-markdown";
import { Compartment } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { vim } from "@replit/codemirror-vim";
import { vscodeKeymap } from "@replit/codemirror-vscode-keymap";
import { EditorView, basicSetup } from "codemirror";
import { useSettingsStore } from "@/stores/settings";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const el = ref<HTMLElement>();
let view: EditorView | undefined;

// Keybinding mode, swappable at runtime; remembered per device (settings store)
const modes = { vscode: "VS Code", vim: "Vim" } as const;
type Mode = keyof typeof modes;
const settings = useSettingsStore();
const mode = computed<Mode>({
  get: () => (settings.plainEditorVim ? "vim" : "vscode"),
  set: (m) => (settings.plainEditorVim = m === "vim"),
});
const keybindings = new Compartment();
const keybindingsFor = (m: Mode) => (m === "vim" ? vim({ status: true }) : keymap.of(vscodeKeymap));

watch(mode, (m) => {
  view?.dispatch({ effects: keybindings.reconfigure(keybindingsFor(m)) });
  view?.focus();
});

// Follow the active DaisyUI theme
const theme = EditorView.theme({
  "&": {
    height: "100%", // fills its box; the document scrolls inside (.cm-scroller)
    backgroundColor: "var(--color-base-100)",
    color: "var(--text)",
    isolation: "isolate",
  },
  // Same font as the rich editor: it's the same knot text
  ".cm-scroller": { fontFamily: "var(--font-sans)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--color-base-content)" },
  ".cm-content": { caretColor: "var(--color-base-content)" },
  ".cm-gutters": {
    backgroundColor: "var(--color-base-200)",
    color: "var(--text)",
    border: "none",
  },
  ".cm-activeLine, .cm-activeLineGutter": {
    backgroundColor: "color-mix(in oklch, var(--color-base-content) 6%, transparent)",
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "color-mix(in oklch, var(--color-primary) 30%, transparent) !important",
  },
  ".cm-fat-cursor": {
    background: "var(--color-primary) !important",
    color: "var(--color-primary-content) !important",
  },
  ".cm-panels": { backgroundColor: "var(--color-base-200)", color: "var(--text)" },
});

onMounted(() => {
  view = new EditorView({
    doc: props.modelValue,
    parent: el.value,
    extensions: [
      keybindings.of(keybindingsFor(mode.value)), // must come before basicSetup
      basicSetup,
      markdown(),
      EditorView.lineWrapping,
      // Ignore bogus IME input (codemirror-vim + input method bug)
      EditorView.inputHandler.of((_view, _from, _to, text) => text.includes("\u0000")),
      theme,
      EditorView.updateListener.of(
        (u) => u.docChanged && emit("update:modelValue", u.state.doc.toString()),
      ),
    ],
  });
  view.focus();
});

onBeforeUnmount(() => view?.destroy());
</script>

<template>
  <div class="flex flex-col gap-2 min-h-0">
    <div class="join">
      <button
        v-for="(label, m) in modes"
        :key="m"
        class="btn btn-sm join-item"
        :class="{ 'btn-active': mode === m }"
        @click="mode = m"
      >
        {{ label }}
      </button>
    </div>

    <div ref="el" class="flex-1 min-h-0 rounded-box border border-base-300 overflow-hidden"></div>
  </div>
</template>
