<script setup lang="ts">
import type { ChainedCommands } from "@tiptap/core";
import type { Editor } from "@tiptap/vue-3";
import { BubbleMenu } from "@tiptap/vue-3/menus";
import { Icon } from "@iconify/vue/offline";
import { bubbleMenuOptions } from "@/lib/editor";

const props = defineProps<{ editor: Editor | null | undefined }>();

type Action = { icon: string; title: string; cmd: (c: ChainedCommands) => ChainedCommands };
// Merging and resizing are left out: Markdown tables can't keep them (see lib/editor.ts).
// Tabler's row and column icons show where the change happens (a + or x at that spot)
const groups: Action[][] = [
  [
    { icon: "tabler:row-insert-top", title: "Add row above", cmd: (c) => c.addRowBefore() },
    { icon: "tabler:row-insert-bottom", title: "Add row below", cmd: (c) => c.addRowAfter() },
    { icon: "tabler:column-insert-left", title: "Add column left", cmd: (c) => c.addColumnBefore() },
    { icon: "tabler:column-insert-right", title: "Add column right", cmd: (c) => c.addColumnAfter() },
  ],
  [
    { icon: "tabler:row-remove", title: "Delete row", cmd: (c) => c.deleteRow() },
    { icon: "tabler:column-remove", title: "Delete column", cmd: (c) => c.deleteColumn() },
    { icon: "lucide:heading", title: "Toggle header row", cmd: (c) => c.toggleHeaderRow() },
    { icon: "lucide:trash-2", title: "Delete table", cmd: (c) => c.deleteTable() },
  ],
];
const run = (a: Action) => props.editor && a.cmd(props.editor.chain().focus()).run();

/**
 * The table the cursor is in, so the menu sits above the table instead of
 * covering the cell being edited.
 *
 * @returns {{ getBoundingClientRect: () => DOMRect } | null} The table's box, or null outside a table
 */
function tableAnchor() {
  const e = props.editor;
  if (!e) return null;
  const at = e.view.domAtPos(e.state.selection.from).node;
  const table = (at instanceof Element ? at : at.parentElement)?.closest("table");
  return table ? { getBoundingClientRect: () => table.getBoundingClientRect() } : null;
}
</script>

<template>
  <!-- Shown while the cursor is in a table (not on text selection) -->
  <BubbleMenu
    v-if="editor"
    :editor="editor"
    plugin-key="tableMenu"
    :should-show="({ editor: e }) => e.isActive('table')"
    :get-referenced-virtual-element="tableAnchor"
    :options="bubbleMenuOptions('top-start')"
  >
    <div class="flex flex-wrap gap-1 rounded-box bg-base-200 p-1 shadow-md">
      <div v-for="(group, i) in groups" :key="i" class="join">
        <button
          v-for="a in group"
          :key="a.title"
          :title="a.title"
          class="btn btn-sm btn-square join-item text-soft"
          @mousedown.prevent
          @click="run(a)"
        >
          <Icon :icon="a.icon" />
        </button>
      </div>
    </div>
  </BubbleMenu>
</template>
