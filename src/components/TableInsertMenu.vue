<script setup lang="ts">
import type { Editor } from "@tiptap/vue-3";
import { Icon } from "@iconify/vue/offline";
import { onKeyStroke, useEventListener } from "@vueuse/core";
import { useTemplateRef } from "vue";

const props = defineProps<{ editor: Editor | null | undefined }>();

/* Table insertion presets (rows x cols) */
const presets = [
  [2, 2],
  [3, 3],
  [2, 3],
  [3, 2],
  [2, 4],
  [3, 4],
] as const;

/* Mapped to Tailwind classes */
const gridCols: Record<number, string> = { 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4" };

const menu = useTemplateRef<HTMLDetailsElement>("menu");
const close = () => menu.value && (menu.value.open = false);

useEventListener(
  document,
  "pointerdown",
  (e) => menu.value?.open && !menu.value.contains(e.target as Node) && close(),
  { capture: true },
);
onKeyStroke("Escape", close);

function insert(rows: number, cols: number) {
  props.editor?.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run();
  close();
}
</script>

<template>
  <details ref="menu" class="dropdown dropdown-center">
    <summary
      class="btn btn-sm text-soft"
      :class="{ 'btn-disabled': !editor }"
      title="Insert table"
      @mousedown.prevent
    >
      <Icon icon="lucide:table" />
    </summary>
    <div
      class="dropdown-content z-30 mt-1 grid w-max grid-cols-2 gap-1 rounded-box bg-base-200 p-2 shadow-md"
    >
      <div
        v-for="[rows, cols] in presets"
        :key="`${rows}x${cols}`"
        class="tooltip"
        :data-tip="`${rows} × ${cols}`"
      >
        <button
          class="btn btn-sm btn-square text-soft"
          :aria-label="`Insert ${rows} × ${cols} table`"
          @mousedown.prevent
          @click="insert(rows, cols)"
        >
          <span class="grid gap-px" :class="gridCols[cols]">
            <span
              v-for="i in rows * cols"
              :key="i"
              class="size-1.5 rounded-[1px]"
              :class="i <= cols ? 'bg-current' : 'bg-current/30'"
            ></span>
          </span>
        </button>
      </div>
    </div>
  </details>
</template>
