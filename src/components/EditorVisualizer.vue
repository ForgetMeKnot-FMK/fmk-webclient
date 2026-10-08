<script setup lang="ts">
import type { Editor } from "@tiptap/vue-3";
import { useClipboard } from "@vueuse/core";
import { computed, ref } from "vue";

const props = defineProps<{ editor: Editor | null | undefined }>();
const showMarkdown = ref(false);

// Updates with every change: the Vue editor's state is reactive
const output = computed(() => {
  const e = props.editor;
  if (!e) return "";
  return showMarkdown.value ? e.getMarkdown() : JSON.stringify(e.getJSON(), null, 2);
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
            class="tab text-soft"
            :class="{ 'tab-active': !showMarkdown }"
            @click="showMarkdown = false"
            >JSON</a
          >
          <a
            role="tab"
            class="tab text-soft"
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
          class="bg-base-200 rounded-box p-4 overflow-auto text-sm max-h-[70dvh]"
        ><code>{{ output }}</code></pre>
      </div>
    </div>
  </div>
</template>
