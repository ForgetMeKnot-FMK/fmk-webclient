<script setup lang="ts">
import { useTypewriter } from "@/composables/useTypewriter";
import { useSettingsStore } from "@/stores/settings";
import { cardColorClass } from "@/lib/FMK/colors";
import type { KnotMeta } from "@/lib/FMK/crypto";
import { Icon } from "@iconify/vue/offline";
import type { Editor } from "@tiptap/vue-3";
import { EditorContent } from "@tiptap/vue-3";
import KnotActions from "./KnotActions.vue";
import PlainEditor from "./PlainEditor.vue";
import RichEditorToolbar from "./RichEditorToolbar.vue";
import TableMenu from "./TableMenu.vue";

import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { reactive, ref, watch, watchEffect } from "vue";

// title: the knot's title (its first line), empty until there is one
// markdown: the knot's Markdown as written (see useKnotMarkdown), shown in Plain mode
const props = defineProps<{
  editor: Editor | null | undefined;
  markdown: string | null;
  status?: string;
  title?: string;
}>();
const title = reactive(useTypewriter(() => props.title ?? ""));
// Pin + color; the actions are hidden when no meta is bound
const meta = defineModel<KnotMeta>("meta");
// Close button (the parent decides where to go); text typed in Plain mode
const emit = defineEmits<{ close: []; plainInput: [markdown: string] }>();
// Disable spellcheck inside code blocks
const noSpellcheck = new Plugin({
  props: {
    decorations(state) {
      const decos: Decoration[] = [];
      state.doc.descendants((node, pos) => {
        if (node.type.name === "codeBlock")
          decos.push(Decoration.node(pos, pos + node.nodeSize, { spellcheck: "false" }));
      });
      return DecorationSet.create(state.doc, decos);
    },
  },
});
// Once per editor (a watchEffect would re-run on every change: the editor's state is reactive)
watch(
  () => props.editor,
  (e) => e?.registerPlugin(noSpellcheck),
  { immediate: true },
);

const preview = defineModel<boolean>("preview", { default: false });
const mode = ref<"rich" | "plain">("rich");
// Formatting toolbar: collapsed on phones (it wraps onto several rows there), open otherwise
const toolbarOpen = ref(window.matchMedia("(min-width: 640px)").matches);
const markdownText = ref("");

// Markdown is the bridge between the two editors. Plain shows it as written, not as the
// rich editor would write it
const settings = useSettingsStore();
function setMode(next: "rich" | "plain") {
  if (next === "plain") markdownText.value = props.markdown ?? "";
  mode.value = next;
  settings.preferredEditor = next; // the last one used is the preferred one
}

// Open in the preferred editor, once the knot's Markdown is ready (after the editor's "create")
watch(
  () => props.markdown !== null,
  (ready) => ready && settings.preferredEditor === "plain" && setMode("plain"),
  { immediate: true },
);

// Keep the rich editor (and the Visualizer) in sync while typing in plain mode
function onPlainInput(md: string) {
  markdownText.value = md;
  emit("plainInput", md);
}

watchEffect(() => {
  // For debugging and the e2e tests only: in production, page scripts can't read the open
  // (decrypted) knot through `window`
  if (import.meta.env.DEV && props.editor) window.editor = props.editor;
});
</script>

<template>
  <div class="card card-border" :class="cardColorClass(meta?.color)">
    <!-- Fills the card: header (and toolbar) stay put, only the contents scroll -->
    <div class="card-body gap-4 p-4 sm:p-6 min-h-0">
      <!-- Phones: title, status and close on one row, the controls on a second; sm and up: one row -->
      <div class="flex flex-wrap items-center gap-2">
        <!-- basis-0: a long title shrinks (truncated) instead of pushing the rest onto another row.
             Title changes are typed out (see useTypewriter), with a caret while typing -->
        <h2 v-if="title.before || title.after" class="card-title basis-0 grow min-w-0 truncate block">
          {{ title.before
          }}<span
            v-if="title.typing"
            class="inline-block w-0.5 h-[1.1em] -mb-[0.2em] mx-px bg-current"
          ></span
          >{{ title.after }}
        </h2>
        <span class="ml-auto shrink-0 text-sm text-base-content/60">{{ status }}</span>
        <div
          class="order-last basis-full flex items-center justify-between gap-1 sm:order-none sm:basis-auto sm:gap-2"
        >
          <!-- Phones: pin/color at the right edge, so the color menu has room to open leftwards -->
          <KnotActions v-if="meta" v-model:meta="meta" class="order-last sm:order-none" />
          <div class="flex items-center gap-1 sm:gap-2">
            <!-- Icon only on phones, where the row is tight -->
            <button
              class="btn btn-sm max-sm:btn-square"
              :class="{ 'btn-active': preview }"
              title="Preview"
              @click="preview = !preview"
            >
              <Icon icon="lucide:eye" class="sm:hidden" />
              <span class="hidden sm:inline">Preview</span>
            </button>
            <div role="tablist" class="tabs tabs-box tabs-sm flex-nowrap whitespace-nowrap">
              <a
                role="tab"
                class="tab"
                :class="{ 'tab-active': mode === 'rich' }"
                @click="setMode('rich')"
                >Rich</a
              >
              <a
                role="tab"
                class="tab"
                :class="{ 'tab-active': mode === 'plain' }"
                @click="setMode('plain')"
                >Plain</a
              >
            </div>
            <!-- Rich mode only (kept in place in plain mode, so the row doesn't shift) -->
            <button
              class="btn btn-ghost btn-sm btn-square"
              :class="{ invisible: mode !== 'rich' }"
              :title="toolbarOpen ? 'Hide toolbar' : 'Show toolbar'"
              :aria-expanded="toolbarOpen"
              @click="toolbarOpen = !toolbarOpen"
            >
              <Icon :icon="toolbarOpen ? 'lucide:chevrons-up' : 'lucide:chevrons-down'" />
            </button>
          </div>
        </div>
        <button class="btn btn-ghost btn-sm btn-circle" title="Close" @click="emit('close')">
          <Icon icon="lucide:x" />
        </button>
      </div>
      <template v-if="editor">
        <div v-show="mode === 'rich'" class="flex flex-col flex-1 min-h-0">
          <!-- Collapses by animating its row from 1fr to 0fr; hidden from focus and screen readers when closed -->
          <div
            class="grid transition-[grid-template-rows,opacity] duration-200 ease-out"
            :class="toolbarOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0'"
            :inert="!toolbarOpen"
            :aria-hidden="!toolbarOpen"
          >
            <!-- Clipped only while closed (for the collapse), so the table menu can open over the text -->
            <div class="min-h-0" :class="{ 'overflow-hidden': !toolbarOpen }">
              <RichEditorToolbar :editor="editor" />
              <div class="divider my-4"></div>
            </div>
          </div>
          <!-- The scroll area reaches the card's edges (scrollbar at the edge), with the card's
               padding moved inside; never scrolls sideways -->
          <div
            class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden -mx-4 -mb-4 px-4 pb-4 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6"
          >
            <EditorContent :editor="editor" class="h-full" />
            <TableMenu :editor="editor" />
          </div>
        </div>
        <PlainEditor
          v-if="mode === 'plain'"
          class="flex-1"
          :model-value="markdownText"
          @update:model-value="onPlainInput"
        />
      </template>
      <span v-else class="loading loading-spinner"></span>
    </div>
  </div>
</template>
