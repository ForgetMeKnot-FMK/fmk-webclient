<script setup lang="ts">
import { sortAllTaskLists } from "@/lib/editor";
import type { KnotMeta } from "@/lib/FMK/crypto";
import { Icon } from "@iconify/vue/offline";
import type { Editor } from "@tiptap/vue-3";
import { BubbleMenu } from "@tiptap/vue-3/menus";

// Shown while the cursor is in a task list: one button with the knot's checklist toggles
// (see docs/plans/knot-types.md). Saved with the knot's attributes
const props = defineProps<{ editor: Editor }>();
const meta = defineModel<KnotMeta>("meta", { required: true });

// Turning it on puts the lists in order at once; turning it off also ends the grouping
function setSort(on: boolean) {
  meta.value = { ...meta.value, sortChecked: on, groupChecked: on && meta.value.groupChecked };
  if (on) sortAllTaskLists(props.editor);
}
const setGroup = (on: boolean) => (meta.value = { ...meta.value, groupChecked: on });
</script>

<template>
  <BubbleMenu
    :editor="editor"
    plugin-key="taskListMenu"
    :should-show="({ editor: e }) => e.isEditable && e.isActive('taskList') && !e.isActive('table')"
    :options="{ placement: 'top-end', offset: 6, flip: true, shift: { padding: 8 } }"
  >
    <!-- <details>, not a focus dropdown: the editor keeps its cursor (buttons don't take focus) -->
    <details class="dropdown dropdown-end" data-checklist-menu>
      <summary
        class="btn btn-sm btn-square bg-base-200 text-soft shadow-md"
        title="Checklist options"
        @mousedown.prevent
      >
        <Icon icon="lucide:list-checks" />
      </summary>
      <div class="dropdown-content z-30 mt-1 w-64 rounded-box bg-base-200 p-2 shadow-md">
        <button
          class="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-sm hover:bg-base-content/5"
          role="switch"
          :aria-checked="meta.sortChecked"
          @mousedown.prevent
          @click="setSort(!meta.sortChecked)"
        >
          Move checked items down
          <input type="checkbox" class="toggle toggle-sm pointer-events-none" tabindex="-1" :checked="meta.sortChecked" />
        </button>
        <button
          class="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-sm hover:bg-base-content/5 disabled:opacity-50"
          role="switch"
          :aria-checked="meta.groupChecked"
          :disabled="!meta.sortChecked"
          :title="meta.sortChecked ? undefined : 'Needs “Move checked items down”'"
          @mousedown.prevent
          @click="setGroup(!meta.groupChecked)"
        >
          Group checked items
          <input type="checkbox" class="toggle toggle-sm pointer-events-none" tabindex="-1" :checked="meta.groupChecked" />
        </button>
      </div>
    </details>
  </BubbleMenu>
</template>
