<script setup lang="ts">
import type { Editor } from "@vizel/core";
// import type { Editor } from "@tiptap/core";
import { getVizelMarkdown } from "@vizel/core";
import { useVizelState } from "@vizel/vue";
import { useClipboard } from "@vueuse/core";
import { computed, ref, watchEffect } from "vue";

const props = defineProps<{ editor: Editor | null }>();
const showMarkdown = ref(false);
const tick = useVizelState(() => props.editor);

watchEffect(() => {
  window.editor = props.editor as Editor;
});

const output = computed(() => {
  // Hack to make the visualizer react to the editor's changes
  // oxlint-disable-next-line no-unused-expressions
  tick.value;
  const e = props.editor;
  if (!e) return "";
  return showMarkdown.value ? getVizelMarkdown(e) : JSON.stringify(e.getJSON(), null, 2);
});

const { copy, copied } = useClipboard({ source: output });
</script>

<template>
  <div class="card card-border bg-base-100">
    <div class="card-body gap-4">
      <div class="flex items-center justify-between">
        <h2 class="card-title">Visualizer</h2>
        <div role="tablist" class="tabs tabs-box tabs-sm">
          <a
            role="tab"
            class="tab"
            :class="{ 'tab-active': !showMarkdown }"
            @click="showMarkdown = false"
            >JSON</a
          >
          <a
            role="tab"
            class="tab"
            :class="{ 'tab-active': showMarkdown }"
            @click="showMarkdown = true"
            >Markdown</a
          >
        </div>
      </div>
      <div class="relative">
        <button class="btn btn-xs absolute top-2 right-2" @click="copy()">
          {{ copied ? "Copied" : "Copy" }}
        </button>
        <pre
          class="bg-base-200 rounded-box p-4 overflow-auto text-sm max-h-[70vh]"
        ><code>{{ output }}</code></pre>
      </div>
    </div>
  </div>
</template>
