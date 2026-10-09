<script setup lang="ts">
import CategoryPicker from "@/components/CategoryPicker.vue";
import LabelPicker from "@/components/LabelPicker.vue";
import TagEditor from "@/components/TagEditor.vue";
import type { KnotMeta } from "@/lib/FMK/crypto";
import { Icon } from "@iconify/vue/offline";
import { computed, nextTick, ref, useTemplateRef } from "vue";

// The card's "more" menu: labels, category and tags right in the menu (like Keep's
// "Add label"), Archive, and Info, which opens the details dialog (left out with `noInfo`, in
// the editor)
const meta = defineModel<KnotMeta>("meta", { required: true });
const { noInfo = false } = defineProps<{ noInfo?: boolean }>();
const emit = defineEmits<{ info: [] }>();

type Panel = "menu" | "labels" | "category" | "tags";
const panel = ref<Panel>("menu");
const root = useTemplateRef<HTMLElement>("root");
const content = useTemplateRef<HTMLElement>("content");

const field = <K extends "labels" | "category" | "tags">(key: K) =>
  computed({
    get: () => meta.value[key],
    set: (v: KnotMeta[K]) => (meta.value = { ...meta.value, [key]: v }),
  });
const labels = field("labels");
const category = field("category");
const tags = field("tags");

// The menu stays open while focus is inside it, but the clicked button disappears with the old
// panel. So focus moves to the menu itself first (a hidden field can't take focus), then to
// the new panel's field
async function show(p: Panel) {
  content.value?.focus();
  panel.value = p;
  await nextTick();
  (content.value?.querySelector("input") ?? content.value)?.focus();
}

// Closed (focus left the menu): start from the menu next time. Checked a moment later:
// switching panels removes the focused button, which also fires focusout
function onFocusOut() {
  setTimeout(() => {
    if (!root.value?.contains(document.activeElement)) panel.value = "menu";
  });
}

function openInfo() {
  (document.activeElement as HTMLElement | null)?.blur(); // closes the menu
  emit("info");
}

// Archiving (or taking out of the archive) unpins, and puts the knot on top of its new list. The
// category, labels and tags stay
function toggleArchive() {
  (document.activeElement as HTMLElement | null)?.blur(); // closes the menu
  meta.value = { ...meta.value, archived: !meta.value.archived, pinned: false, order: Date.now() };
}

const titles: Record<Exclude<Panel, "menu">, string> = {
  labels: "Ribbons",
  category: "Basket",
  tags: "Stitches",
};
</script>

<template>
  <div ref="root" class="dropdown dropdown-end" @focusout="onFocusOut">
    <div tabindex="0" role="button" class="btn btn-ghost btn-sm btn-circle" title="More">
      <Icon icon="lucide:ellipsis-vertical" />
    </div>
    <div
      ref="content"
      tabindex="0"
      class="dropdown-content w-64 bg-base-100 rounded-box z-10 p-2 shadow-md"
      data-knot-menu
    >
      <ul v-if="panel === 'menu'" class="menu menu-sm w-full p-0">
        <li>
          <button @click="show('labels')"><Icon icon="lucide:ribbon" /> Change ribbons</button>
        </li>
        <li>
          <button @click="show('category')"><Icon icon="lucide:shopping-basket" /> Change basket</button>
        </li>
        <li>
          <button @click="show('tags')"><Icon icon="lucide:hash" /> Edit stitches</button>
        </li>
        <li>
          <button @click="toggleArchive">
            <template v-if="meta.archived"><Icon icon="lucide:archive-restore" /> Unarchive</template>
            <template v-else><Icon icon="lucide:archive" /> Archive</template>
          </button>
        </li>
        <li v-if="!noInfo">
          <button @click="openInfo"><Icon icon="lucide:info" /> Info</button>
        </li>
        <!-- More entries from where the menu is used (the editor's Delete) -->
        <slot />
      </ul>
      <div v-else class="flex flex-col gap-2">
        <div class="flex items-center gap-1">
          <button class="btn btn-ghost btn-xs btn-circle" title="Back" @click="show('menu')">
            <Icon icon="lucide:arrow-left" />
          </button>
          <span class="text-sm font-semibold">{{ titles[panel] }}</span>
        </div>
        <LabelPicker v-if="panel === 'labels'" v-model="labels" />
        <CategoryPicker v-else-if="panel === 'category'" v-model="category" />
        <TagEditor v-else v-model="tags" />
      </div>
    </div>
  </div>
</template>
