<script setup lang="ts">
import { bubbleMenuOptions, mediaAnchor } from "@/lib/editor";
import { Icon } from "@iconify/vue/offline";
import { isValidYoutubeUrl } from "@tiptap/extension-youtube";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/vue-3";
import { BubbleMenu } from "@tiptap/vue-3/menus";
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";

const props = defineProps<{ editor: Editor }>();

const PLUGIN_KEY = "youtubeMenu";
const open = ref(false);
const input = useTemplateRef<HTMLInputElement>("input");

const options = { ...bubbleMenuOptions("top"), onHide: () => (open.value = false) };

/**
 * Gets the selected YT embed's link.
 *
 * `null` when not selecting a YT embed.
 *
 * @param {EditorState} state The editor's state
 * @returns {string | null} The YouTube URL, or null
 */
const embedSrc = (state: EditorState): string | null => {
  const sel = state.selection;
  return sel instanceof NodeSelection && sel.node.type.name === "youtube"
    ? String(sel.node.attrs.src ?? "")
    : null;
};

const src = computed(() => embedSrc(props.editor.state));
const draft = ref("");
watch(src, (s) => (draft.value = s ?? ""), { immediate: true });

const link = computed(() => draft.value.trim());
const valid = computed(() => !!isValidYoutubeUrl(link.value));
const changed = computed(() => link.value !== src.value);

/**
 * Opens or closes the link input field on YT embeds.
 *
 * @param {boolean} next Open or closed
 */
async function setOpen(next: boolean) {
  open.value = next;
  await nextTick();
  props.editor.view.dispatch(props.editor.state.tr.setMeta(PLUGIN_KEY, "updatePosition"));
  if (next) input.value?.select();
}

/* Update the YT embed on changing the link */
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
        <label
          class="input input-sm join-item w-72 max-w-full"
          :class="{ 'input-error': link && !valid }"
        >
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
