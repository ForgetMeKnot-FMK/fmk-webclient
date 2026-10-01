<script setup lang="ts">
import { getVizelMarkdown, type Editor } from "@vizel/core";
import { VizelBubbleMenu, VizelEditor } from "@vizel/vue";
import PlainEditor from "./PlainEditor.vue";
import RichEditorToolbar from "./RichEditorToolbar.vue";

import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ref, watchEffect } from "vue";

const props = defineProps<{ editor: Editor | null; status?: string }>();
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
  <div class="card card-border bg-base-100">
    <div class="card-body gap-4">
      <div class="flex items-center justify-between">
        <h2 class="card-title">Editor</h2>
        <div class="flex items-center gap-2">
          <span class="text-sm text-base-content/60">{{ status }}</span>
          <button class="btn btn-sm" :class="{ 'btn-active': preview }" @click="preview = !preview">
            Preview
          </button>
          <div role="tablist" class="tabs tabs-box tabs-sm">
            <a
              role="tab"
              class="tab"
              :class="{ 'tab-active': mode === 'rich' }"
              @click="setMode('rich')"
              >Rich text</a
            >
            <a
              role="tab"
              class="tab"
              :class="{ 'tab-active': mode === 'plain' }"
              @click="setMode('plain')"
              >Plain text</a
            >
          </div>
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
