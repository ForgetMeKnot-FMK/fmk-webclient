<script setup lang="ts">
import { Icon } from "@iconify/vue/offline";
import { NodeSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/vue-3";
import { BubbleMenu } from "@tiptap/vue-3/menus";
import { bubbleMenuOptions, mediaAnchor } from "@/lib/editor";

// Shown when an image is selected, just above it and centered on it (`mediaAnchor`): move it
// up or down (its order picks the knot's cover: the first image), and give it back its own
// size after a resize. Dragging works too, but not well on touch
const props = defineProps<{ editor: Editor }>();

/**
 * Moves the selected image past the block before or after it, and keeps it selected.
 *
 * Example: images A then B, B selected: Move up gives B then A (B is the cover now).
 *
 * @param {-1 | 1} dir -1 up, 1 down
 */
function move(dir: -1 | 1) {
  const { state, view } = props.editor;
  const sel = state.selection;
  if (!(sel instanceof NodeSelection) || sel.node.type.name !== "image") return;
  const $at = state.doc.resolve(sel.from);
  const index = $at.index();
  if (index + dir < 0 || index + dir >= $at.parent.childCount) return;
  const other = $at.parent.child(index + dir);
  const tr = state.tr.delete(sel.from, sel.to);
  const to = dir < 0 ? sel.from - other.nodeSize : sel.from + other.nodeSize;
  tr.insert(to, sel.node);
  tr.setSelection(NodeSelection.create(tr.doc, to));
  view.dispatch(tr.scrollIntoView());
}

// Resized by its corners (see KnotImage in lib/editor.ts): back to the size it shows without one
const resized = (e: Editor) => !!e.getAttributes("image").width;
const resetSize = () => props.editor.chain().updateAttributes("image", { width: null }).run();

const canMove = (e: Editor, dir: -1 | 1) => {
  const sel = e.state.selection;
  if (!(sel instanceof NodeSelection)) return false;
  const $at = e.state.doc.resolve(sel.from);
  const to = $at.index() + dir;
  return to >= 0 && to < $at.parent.childCount;
};
</script>

<template>
  <BubbleMenu
    :editor="editor"
    plugin-key="imageMenu"
    :should-show="({ editor: e, state }) => e.isEditable && state.selection instanceof NodeSelection && state.selection.node.type.name === 'image'"
    :get-referenced-virtual-element="() => mediaAnchor(editor)"
    :options="bubbleMenuOptions('top')"
  >
    <div class="join rounded-box bg-base-200 p-1 shadow-md" data-image-menu>
      <button class="btn btn-sm btn-square join-item text-soft" title="Move up" :disabled="!canMove(editor, -1)" @mousedown.prevent @click="move(-1)">
        <Icon icon="lucide:arrow-up" />
      </button>
      <button class="btn btn-sm btn-square join-item text-soft" title="Move down" :disabled="!canMove(editor, 1)" @mousedown.prevent @click="move(1)">
        <Icon icon="lucide:arrow-down" />
      </button>
      <button class="btn btn-sm btn-square join-item text-soft" title="Original size" :disabled="!resized(editor)" @mousedown.prevent @click="resetSize">
        <Icon icon="lucide:scaling" />
      </button>
    </div>
  </BubbleMenu>
</template>
