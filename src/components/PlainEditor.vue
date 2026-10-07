<script setup lang="ts">
import { useSettingsStore } from "@/stores/settings";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { lintKeymap } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { Icon } from "@iconify/vue/offline";
import { vim } from "@replit/codemirror-vim";
import { vscodeKeymap } from "@replit/codemirror-vscode-keymap";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

// cursor: where the cursor starts (an offset in the text), so switching modes keeps its place
// readOnly: shown, but not editable (another tab edits the knot, or a conflict waits)
const props = defineProps<{ modelValue: string; cursor?: number; readOnly?: boolean }>();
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

// The gutter on the left (line numbers and fold markers), swappable at runtime like the keys.
// Off: no gutter at all; remembered per device (settings store)
const gutter = new Compartment();
const gutterFor = (on: boolean): Extension =>
  on ? [lineNumbers(), highlightActiveLineGutter(), foldGutter()] : [];
watch(
  () => settings.plainEditorLineNumbers,
  (on) => view?.dispatch({ effects: gutter.reconfigure(gutterFor(on)) }),
);

// Read-only, switchable like the keys
const lock = new Compartment();
const lockFor = (readOnly: boolean): Extension => [
  EditorState.readOnly.of(readOnly),
  EditorView.editable.of(!readOnly),
];
watch(
  () => props.readOnly,
  (readOnly) => view?.dispatch({ effects: lock.reconfigure(lockFor(!!readOnly)) }),
);

// CodeMirror's `basicSetup`, without the gutter (in its own compartment above). Copied from
// the `codemirror` package, as its docs suggest for changing the setup
const setup: Extension = [
  highlightSpecialChars(),
  history(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...foldKeymap,
    ...completionKeymap,
    ...lintKeymap,
  ]),
];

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
      keybindings.of(keybindingsFor(mode.value)), // must come before the setup
      lock.of(lockFor(!!props.readOnly)),
      gutter.of(gutterFor(settings.plainEditorLineNumbers)),
      setup,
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
  const anchor = Math.min(props.cursor ?? 0, view.state.doc.length);
  view.dispatch({ selection: { anchor }, scrollIntoView: true });
  // Not on touch screens: focusing opens the on-screen keyboard over the text at once
  if (!window.matchMedia("(pointer: coarse)").matches) view.focus();
});

// Where the cursor is (an offset in the text), for switching back to Rich
defineExpose({ cursor: () => view?.state.selection.main.head ?? 0 });

onBeforeUnmount(() => view?.destroy());
</script>

<template>
  <div class="flex flex-col gap-2 min-h-0">
    <div class="flex items-center gap-2">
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
      <button
        class="btn btn-sm btn-square"
        :class="{ 'btn-active': settings.plainEditorLineNumbers }"
        title="Line numbers"
        :aria-pressed="settings.plainEditorLineNumbers"
        @click="settings.plainEditorLineNumbers = !settings.plainEditorLineNumbers"
      >
        <Icon icon="lucide:list-ordered" />
      </button>
    </div>

    <div ref="el" class="flex-1 min-h-0 rounded-box border border-base-300 overflow-hidden"></div>
  </div>
</template>
