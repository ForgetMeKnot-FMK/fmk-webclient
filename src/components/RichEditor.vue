<script setup lang="ts">
import KnotLoader from "./KnotLoader.vue";
import { swatchOf, useTaxonomy } from "@/composables/useTaxonomy";
import { useTypewriter } from "@/composables/useTypewriter";
import { useSettingsStore } from "@/stores/settings";
import { markdownOffsetFor, richPosFor } from "@/lib/editorCursor";
import { cardColorClass } from "@/lib/FMK/colors";
import type { KnotMeta } from "@/lib/FMK/crypto";
import { Icon } from "@iconify/vue/offline";
import type { Editor } from "@tiptap/vue-3";
import { EditorContent } from "@tiptap/vue-3";
import KnotActions from "./KnotActions.vue";
import KnotMenu from "./KnotMenu.vue";
import type PlainEditorType from "./PlainEditor.vue";
import RichEditorToolbar from "./RichEditorToolbar.vue";
import RopeLine from "./RopeLine.vue";
import ImageMenu from "./ImageMenu.vue";
import YoutubeMenu from "./YoutubeMenu.vue";
import TableMenu from "./TableMenu.vue";
import TaskListMenu from "./TaskListMenu.vue";

import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  computed,
  defineAsyncComponent,
  nextTick,
  reactive,
  ref,
  useTemplateRef,
  watch,
  watchEffect,
} from "vue";

// Plain mode (CodeMirror, Vim) is most of the editor's code: loaded the first time it's opened
const PlainEditor = defineAsyncComponent(() => import("./PlainEditor.vue"));

// title: the knot's title (its first line), empty until there is one
// markdown: the knot's Markdown as written (see useKnotMarkdown), shown in Plain mode
// tying: a new knot was just saved for the first time: the status shows a knot being tied
// readOnly: the knot can't be edited here now (another tab edits it, or a conflict waits for a
// choice): the text, the toolbar and the actions are locked. The default slot shows a banner
// under the header (why, and what can be done)
const props = defineProps<{
  editor: Editor | null | undefined;
  markdown: string | null;
  status?: string;
  tying?: boolean;
  title?: string;
  readOnly?: boolean;
}>();
const title = reactive(useTypewriter(() => props.title ?? ""));
// Pin, color, labels, category, tags, archive; the actions are hidden when no meta is bound
const meta = defineModel<KnotMeta>("meta");
// Shown under the header (changed through the ⋮ menu, as on the cards)
const { labelsOf, categoryPath } = useTaxonomy();
const labels = computed(() => (meta.value ? labelsOf(meta.value.labels) : []));
const category = computed(() => categoryPath(meta.value?.category ?? null).join(" / "));
// Close button (the parent decides where to go); text typed in Plain mode, and `flushPlain` to
// get it into the rich editor now (it follows a moment later otherwise); Delete, once confirmed
const emit = defineEmits<{
  close: [];
  plainInput: [markdown: string];
  flushPlain: [];
  delete: [];
}>();
const confirmDelete = useTemplateRef<HTMLDialogElement>("confirmDelete");
// From the ⋮ menu: close it (it's focus-based), then ask
function openDelete() {
  (document.activeElement as HTMLElement | null)?.blur();
  confirmDelete.value?.showModal();
}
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
watch(
  () => [props.editor, props.readOnly] as const,
  ([e, readOnly]) => e?.setEditable(!readOnly),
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
const plainEditor = useTemplateRef<InstanceType<typeof PlainEditorType>>("plainEditor");
// Where Plain mode's cursor starts: the rich editor's cursor, in the Markdown
const plainCursor = ref(0);

/**
 * Switches between Rich and Plain, keeping the cursor's place.
 *
 * 1. To Plain: show the knot's Markdown, with the cursor where the rich
 *    editor's was (`markdownOffsetFor`).
 * 2. To Rich: first bring the rich editor up to date with what was typed
 *    (`flushPlain`), then put its cursor where Plain's was (`richPosFor`).
 *    The focus only moves there with a mouse (on touch screens it would open
 *    the keyboard).
 * 3. The mode used last is the preferred one (settings).
 *
 * @param {"rich" | "plain"} next The mode to show
 */
function setMode(next: "rich" | "plain") {
  if (next === mode.value) return;
  const e = props.editor;
  let pos: number | null = null;
  if (next === "plain") {
    markdownText.value = props.markdown ?? "";
    plainCursor.value = e ? markdownOffsetFor(e, markdownText.value) : 0;
  } else {
    const offset = plainEditor.value?.cursor() ?? 0;
    emit("flushPlain");
    pos = e ? richPosFor(e, markdownText.value, offset) : null;
  }
  mode.value = next;
  settings.preferredEditor = next; // the last one used is the preferred one
  // Once the rich editor shows again (after the mode change renders)
  if (e && pos !== null) {
    const at = pos;
    void nextTick(() => {
      const chain = e.chain().setTextSelection(at).scrollIntoView();
      (window.matchMedia("(pointer: coarse)").matches ? chain : chain.focus()).run();
    });
  }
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
        <span class="ml-auto shrink-0 text-sm text-soft">
          <KnotLoader v-if="tying" mode="once" :height="16" class="text-base-content" data-tying />
          <template v-else>{{ status }}</template>
        </span>
        <div
          class="order-last basis-full flex items-center justify-between gap-1 sm:order-none sm:basis-auto sm:gap-2"
        >
          <!-- Phones: pin/color at the right edge, so the color menu has room to open leftwards -->
          <div v-if="meta" class="order-last flex items-center gap-1 sm:order-none" :inert="readOnly">
            <KnotActions v-model:meta="meta" />
            <KnotMenu v-model:meta="meta" no-info>
              <li>
                <button class="hover:bg-error hover:text-error-content" @click="openDelete">
                  <Icon icon="lucide:trash-2" /> Delete
                </button>
              </li>
            </KnotMenu>
          </div>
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
                class="tab text-soft"
                :class="{ 'tab-active': mode === 'rich' }"
                @click="setMode('rich')"
                >Rich</a
              >
              <a
                role="tab"
                class="tab text-soft"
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
      <slot />
      <div
        v-if="meta && (meta.archived || category || labels.length || meta.tags.length)"
        class="-mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-soft"
        data-editor-taxonomy
      >
        <span v-if="meta.archived" class="inline-flex items-center gap-1">
          <Icon icon="lucide:archive" /> Archived
        </span>
        <span v-if="category" class="inline-flex items-center gap-1" data-category>
          <Icon icon="lucide:shopping-basket" /> {{ category }}
        </span>
        <span v-for="l in labels" :key="l.id" class="knot-chip">
          <span v-if="swatchOf(l.color)" class="size-2 rounded-full" :class="swatchOf(l.color)!"></span>
          {{ l.name }}
        </span>
        <span v-for="t in meta.tags" :key="t">#{{ t }}</span>
      </div>
      <template v-if="editor">
        <div v-show="mode === 'rich'" class="flex flex-col flex-1 min-h-0">
          <!-- Collapses by animating its row from 1fr to 0fr; hidden from focus and screen readers when closed -->
          <div
            class="grid transition-[grid-template-rows,opacity] duration-200 ease-out"
            :class="toolbarOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0'"
            :inert="!toolbarOpen || readOnly"
            :aria-hidden="!toolbarOpen"
          >
            <!-- Clipped only while closed (for the collapse), so the table menu can open over the text -->
            <div class="min-h-0" :class="{ 'overflow-hidden': !toolbarOpen }">
              <RichEditorToolbar :editor="editor" />
              <RopeLine class="my-4 text-base-content/30" />
            </div>
          </div>
          <!-- The scroll area reaches the card's edges (scrollbar at the edge), with the card's
               padding moved inside; never scrolls sideways -->
          <div
            class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden -mx-4 -mb-4 px-4 pb-4 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6"
          >
            <EditorContent :editor="editor" class="h-full" />
            <!-- Each bubble menu in its own element: Tiptap moves a menu's element elsewhere, and
                 Vue would lose its place among siblings -->
            <template v-if="!readOnly">
              <div><TableMenu :editor="editor" /></div>
              <div v-if="meta"><TaskListMenu v-model:meta="meta" :editor="editor" /></div>
              <div><ImageMenu :editor="editor" /></div>
              <div><YoutubeMenu :editor="editor" /></div>
            </template>
          </div>
        </div>
        <PlainEditor
          v-if="mode === 'plain'"
          ref="plainEditor"
          class="flex-1"
          :cursor="plainCursor"
          :read-only="readOnly"
          :model-value="markdownText"
          @update:model-value="onPlainInput"
        />
      </template>
      <KnotLoader v-else class="text-base-content" />
    </div>

    <dialog ref="confirmDelete" class="modal">
      <div class="modal-box">
        <h3 class="text-lg font-bold">Cut this knot loose?</h3>
        <p class="py-4">It goes to the Trash. You can tie it back from there.</p>
        <div class="modal-action">
          <form method="dialog" class="flex gap-2">
            <button class="btn">Cancel</button>
            <button class="btn btn-error" @click="emit('delete')">Cut loose</button>
          </form>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>
  </div>
</template>
