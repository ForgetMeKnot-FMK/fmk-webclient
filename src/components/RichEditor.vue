<script setup lang="ts">
import { cardColorClass } from "@/lib/knotColors";
import type { KnotMeta } from "@/lib/knotCrypto";
import { Icon } from "@iconify/vue";
import { getVizelMarkdown, type Editor } from "@vizel/core";
import { VizelBubbleMenu, VizelEditor } from "@vizel/vue";
import KnotActions from "./KnotActions.vue";
import PlainEditor from "./PlainEditor.vue";
import RichEditorToolbar from "./RichEditorToolbar.vue";

import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ref, watchEffect } from "vue";

const props = defineProps<{ editor: Editor | null; status?: string }>();
// Pin + color; the actions are hidden when no meta is bound
const meta = defineModel<KnotMeta>("meta");
// Close button; the parent decides where to go
const emit = defineEmits<{ close: [] }>();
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
watchEffect(() => props.editor?.registerPlugin(noSpellcheck));

const preview = defineModel<boolean>("preview", { default: false });
const mode = ref<"rich" | "plain">("rich");
const markdownText = ref("");

// Markdown is the bridge between the two editors
function setMode(next: "rich" | "plain") {
  if (next === "plain" && props.editor) markdownText.value = getVizelMarkdown(props.editor);
  mode.value = next;
}

// Keep Vizel (and the Visualizer) in sync while typing in plain mode
function onPlainInput(md: string) {
  markdownText.value = md;
  props.editor?.commands.setContent(md);
}

watchEffect(() => {
  window.editor = props.editor as Editor;
});
</script>

<template>
  <div class="card card-border" :class="cardColorClass(meta?.color)">
    <div class="card-body gap-4">
      <div class="flex items-center justify-between">
        <h2 class="card-title">Editor</h2>
        <div class="flex items-center gap-2">
          <span class="text-sm text-base-content/60">{{ status }}</span>
          <KnotActions v-if="meta" v-model:meta="meta" />
          <button class="btn btn-sm" :class="{ 'btn-active': preview }" @click="preview = !preview">
            Preview
          </button>
          <div role="tablist" class="tabs tabs-box tabs-sm">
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
          <button class="btn btn-ghost btn-sm btn-circle" title="Close" @click="emit('close')">
            <Icon icon="lucide:x" />
          </button>
        </div>
      </div>
      <template v-if="editor">
        <div v-show="mode === 'rich'" class="flex flex-col gap-4">
          <RichEditorToolbar :editor="editor" />
          <div class="divider my-0"></div>
          <VizelEditor :editor="editor" />
          <!-- <VizelBubbleMenu :editor="editor" /> -->
          <VizelBubbleMenu v-if="mode === 'rich'" :editor="editor" />
        </div>
        <PlainEditor
          v-if="mode === 'plain'"
          :model-value="markdownText"
          @update:model-value="onPlainInput"
        />
      </template>
      <span v-else class="loading loading-spinner"></span>
    </div>
  </div>
</template>
