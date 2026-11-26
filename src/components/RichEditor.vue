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

const PlainEditor = defineAsyncComponent(() => import("./PlainEditor.vue"));

const props = defineProps<{
  editor: Editor | null | undefined;
  markdown: string | null;
  status?: string;
  /* whether to show the knot-tying animation */
  tying?: boolean;
  title?: string;
  readOnly?: boolean;
}>();

/* Attributes */
const title = reactive(useTypewriter(() => props.title ?? ""));
const meta = defineModel<KnotMeta>("meta");
const { labelsOf, categoryPath } = useTaxonomy();
const labels = computed(() => (meta.value ? labelsOf(meta.value.labels) : []));
const category = computed(() => categoryPath(meta.value?.category ?? null).join(" / "));

const emit = defineEmits<{
  close: [];
  plainInput: [markdown: string];
  flushPlain: [];
  delete: [];
}>();

/* Deletion */
const confirmDelete = useTemplateRef<HTMLDialogElement>("confirmDelete");

function openDelete() {
  (document.activeElement as HTMLElement | null)?.blur();
  confirmDelete.value?.showModal();
}

/* Disable spellcheck inside code blocks */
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

/* Must run only once! */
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

/* Text format toolbar, is collapsed by default on phones */
const toolbarOpen = ref(window.matchMedia("(min-width: 640px)").matches);

const markdownText = ref("");

const settings = useSettingsStore();
const plainEditor = useTemplateRef<InstanceType<typeof PlainEditorType>>("plainEditor");

/* Where the plain editor's cursor starts */
const plainCursor = ref(0);

/**
 * Switches between Rich and Plain editor. Preserves cursor position.
 *
 * @param {"rich" | "plain"} next The editor mode to show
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
  /* Preferred editor mode is the last used mode */
  settings.preferredEditor = next;

  /* If the rich editor opens (e.g. after the mode change) */
  if (e && pos !== null) {
    const at = pos;
    void nextTick(() => {
      const chain = e.chain().setTextSelection(at).scrollIntoView();
      (window.matchMedia("(pointer: coarse)").matches ? chain : chain.focus()).run();
    });
  }
}

watch(
  () => props.markdown !== null,
  (ready) => ready && settings.preferredEditor === "plain" && setMode("plain"),
  { immediate: true },
);

function onPlainInput(md: string) {
  markdownText.value = md;
  emit("plainInput", md);
}

watchEffect(() => {
  /* For debugging and the e2e tests only! */
  if (import.meta.env.DEV && props.editor) window.editor = props.editor;
});
</script>

<template>
  <div class="card card-border" :class="cardColorClass(meta?.color)">
    <div class="card-body gap-4 p-4 sm:p-6 min-h-0">
      <div class="flex flex-wrap items-center gap-2">
        <h2
          v-if="title.before || title.after"
          class="card-title basis-0 grow min-w-0 truncate block"
        >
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
          <div
            v-if="meta"
            class="order-last flex items-center gap-1 sm:order-none"
            :inert="readOnly"
          >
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
          <span
            v-if="swatchOf(l.color)"
            class="size-2 rounded-full"
            :class="swatchOf(l.color)!"
          ></span>
          {{ l.name }}
        </span>
        <span v-for="t in meta.tags" :key="t">#{{ t }}</span>
      </div>
      <template v-if="editor">
        <div v-show="mode === 'rich'" class="flex flex-col flex-1 min-h-0">
          <div
            class="grid transition-[grid-template-rows,opacity] duration-200 ease-out"
            :class="toolbarOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0'"
            :inert="!toolbarOpen || readOnly"
            :aria-hidden="!toolbarOpen"
          >
            <div class="min-h-0" :class="{ 'overflow-hidden': !toolbarOpen }">
              <RichEditorToolbar :editor="editor" />
              <RopeLine class="my-4 text-base-content/30" />
            </div>
          </div>
          <div
            class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden -mx-4 -mb-4 px-4 pb-4 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6"
          >
            <EditorContent :editor="editor" class="h-full" />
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
