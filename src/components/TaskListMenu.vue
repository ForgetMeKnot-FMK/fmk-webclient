<script setup lang="ts">
import { bubbleMenuOptions, sortAllTaskLists } from "@/lib/editor";
import type { KnotMeta } from "@/lib/FMK/crypto";
import { Icon } from "@iconify/vue/offline";
import type { Editor } from "@tiptap/vue-3";
import { BubbleMenu } from "@tiptap/vue-3/menus";
import { onKeyStroke, onClickOutside } from "@vueuse/core";
import { nextTick, ref, useTemplateRef } from "vue";

// Shown while the cursor is in a task list: one button with the knot's checklist toggles
// (see docs/plans/knot-types.md). Saved with the knot's attributes
const props = defineProps<{ editor: Editor }>();
const meta = defineModel<KnotMeta>("meta", { required: true });

const PLUGIN_KEY = "taskListMenu";
const open = ref(false);
const root = useTemplateRef<HTMLElement>("root");
// The menu went away (the cursor left the list): it shows closed next time
const options = { ...bubbleMenuOptions("top-end"), onHide: () => (open.value = false) };

/**
 * Opens or closes the toggles. They open inside the floating menu (not as a dropdown of it),
 * so the menu grows, and is placed again to fit the editor (see `bubbleMenuOptions`).
 *
 * @param {boolean} next Open or closed
 */
async function setOpen(next: boolean) {
  open.value = next;
  await nextTick();
  props.editor.view.dispatch(props.editor.state.tr.setMeta(PLUGIN_KEY, "updatePosition"));
}
onKeyStroke("Escape", () => open.value && setOpen(false));
onClickOutside(root, () => open.value && setOpen(false));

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
    :plugin-key="PLUGIN_KEY"
    :should-show="({ editor: e }) => e.isEditable && e.isActive('taskList') && !e.isActive('table')"
    :options="options"
  >
    <!-- Buttons don't take the focus: the editor keeps its cursor -->
    <div ref="root" class="flex flex-col items-end rounded-box bg-base-200 shadow-md" data-checklist-menu>
      <button
        class="btn btn-sm btn-square btn-ghost text-soft"
        title="Checklist options"
        :aria-expanded="open"
        @mousedown.prevent
        @click="setOpen(!open)"
      >
        <Icon icon="lucide:list-checks" />
      </button>
      <div v-if="open" class="w-64 max-w-full p-2 pt-0">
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
    </div>
  </BubbleMenu>
</template>
