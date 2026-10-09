<script setup lang="ts">
import { bubbleMenuOptions, mediaAnchor } from "@/lib/editor";
import { Icon } from "@iconify/vue/offline";
import { isValidYoutubeUrl } from "@tiptap/extension-youtube";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/vue-3";
import { BubbleMenu } from "@tiptap/vue-3/menus";
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";

// Shown when a YouTube embed is selected (its first click, see KnotYoutube in lib/editor.ts),
// just above the video and centered on it: one Edit link button, which opens the link field.
// Enter or the tick changes the video; Escape puts the link back and closes the field
const props = defineProps<{ editor: Editor }>();

const PLUGIN_KEY = "youtubeMenu";
const open = ref(false);
const input = useTemplateRef<HTMLInputElement>("input");
// The menu went away (another selection): it shows closed next time
const options = { ...bubbleMenuOptions("top"), onHide: () => (open.value = false) };

/**
 * The selected embed's link, in a state; null when no embed is selected.
 *
 * `shouldShow` must use the state the menu plugin gives it: the plugin asks while the editor
 * takes a new selection, before Vue's copy of the state (`src`) has followed. With the copy, a
 * click on a line of text right after selecting an embed kept the menu, on that line.
 *
 * @param {EditorState} state The editor's state
 * @returns {string | null} The link, or null
 */
const embedSrc = (state: EditorState) => {
  const sel = state.selection;
  return sel instanceof NodeSelection && sel.node.type.name === "youtube"
    ? String(sel.node.attrs.src ?? "")
    : null;
};
// For the template and the field: follows the editor (Vue's copy of its state)
const src = computed(() => embedSrc(props.editor.state));
const draft = ref("");
watch(src, (s) => (draft.value = s ?? ""), { immediate: true });

const link = computed(() => draft.value.trim());
const valid = computed(() => !!isValidYoutubeUrl(link.value));
const changed = computed(() => link.value !== src.value);

/**
 * Opens or closes the link field. The menu grows or shrinks, so it is placed again (centered on
 * the video, see `bubbleMenuOptions`). Opened, the field takes the focus.
 *
 * @param {boolean} next Open or closed
 */
async function setOpen(next: boolean) {
  open.value = next;
  await nextTick();
  props.editor.view.dispatch(props.editor.state.tr.setMeta(PLUGIN_KEY, "updatePosition"));
  if (next) input.value?.select();
}

// The embed shows the new video (the Markdown keeps the link as typed)
function apply() {
  if (!valid.value || !changed.value) return;
  props.editor.chain().focus().updateAttributes("youtube", { src: link.value }).run();
  void setOpen(false);
}

function cancel() {
  draft.value = src.value ?? "";
  void setOpen(false);
  props.editor.commands.focus();
}
</script>

<template>
  <BubbleMenu
    :editor="editor"
    :plugin-key="PLUGIN_KEY"
    :should-show="({ editor: e, state }) => e.isEditable && embedSrc(state) !== null"
    :get-referenced-virtual-element="() => mediaAnchor(editor)"
    :options="options"
  >
    <div class="rounded-box bg-base-200 p-1 shadow-md" data-youtube-menu>
      <button
        v-if="!open"
        class="btn btn-sm btn-square text-soft"
        title="Edit link"
        @mousedown.prevent
        @click="setOpen(true)"
      >
        <Icon icon="lucide:pencil" />
      </button>
      <form v-else class="join" @submit.prevent="apply">
        <label class="input input-sm join-item w-72 max-w-full" :class="{ 'input-error': link && !valid }">
          <Icon icon="lucide:youtube" class="shrink-0 opacity-70" />
          <input
            ref="input"
            v-model="draft"
            type="url"
            aria-label="YouTube link"
            placeholder="https://www.youtube.com/watch?v=…"
            :aria-invalid="!!link && !valid"
            @keydown.esc.prevent="cancel"
          />
        </label>
        <button
          type="submit"
          class="btn btn-sm btn-square join-item text-soft"
          title="Change the video"
          :disabled="!valid || !changed"
        >
          <Icon icon="lucide:check" />
        </button>
      </form>
    </div>
  </BubbleMenu>
</template>
