<script setup lang="ts">
import { useTaxonomy } from "@/composables/useTaxonomy";
import { emptySearch, type ArchiveFilter, type KnotSearch } from "@/lib/knotSearch";
import { useSearchStore } from "@/stores/search";
import { Icon } from "@iconify/vue/offline";
import { onKeyStroke } from "@vueuse/core";
import { computed, toRef, useTemplateRef } from "vue";
import { useRoute } from "vue-router";

// The index's search field (DaisyUI input + kbd), with a dropdown to narrow it to a category
// or a label. `hotkey`: Ctrl/Cmd+K focuses this one (only one instance on screen should have it)
// The search lives in the search store (shared with the index and the other bar)
const search = toRef(useSearchStore(), "search");
const { hotkey = false } = defineProps<{ hotkey?: boolean }>();

const { categories, labels } = useTaxonomy();
const input = useTemplateRef<HTMLInputElement>("input");
// The archive view lists archived knots only: the archive choice doesn't apply there
const route = useRoute();
const archiveView = computed(() => route.query.archive === "1");
const narrowed = computed(
  () =>
    !!search.value.category ||
    !!search.value.label ||
    (!archiveView.value && search.value.archive !== "exclude"),
);
const archiveChoices: { value: ArchiveFilter; label: string }[] = [
  { value: "exclude", label: "Without archived" },
  { value: "include", label: "With archived" },
  { value: "only", label: "Only archived" },
];

onKeyStroke(
  (e) => hotkey && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k",
  (e) => {
    e.preventDefault();
    input.value?.focus();
    input.value?.select();
  },
);

// Escape in the field: clear it and leave
function onEscape() {
  search.value = { ...search.value, text: "" };
  input.value?.blur();
}

const set = (patch: Partial<KnotSearch>) => (search.value = { ...search.value, ...patch });
</script>

<template>
  <div class="flex items-center gap-1 min-w-0" data-knot-search>
    <label class="input min-w-0 flex-1">
      <Icon icon="lucide:search" class="opacity-50" />
      <input
        ref="input"
        type="search"
        placeholder="Search, or #tag"
        :value="search.text"
        @input="set({ text: ($event.target as HTMLInputElement).value })"
        @keydown.esc.stop="onEscape"
      />
      <kbd v-if="hotkey" class="kbd kbd-sm max-sm:hidden">Ctrl K</kbd>
    </label>

    <div class="dropdown dropdown-end">
      <div
        tabindex="0"
        role="button"
        class="btn btn-ghost btn-square"
        :class="{ 'btn-active': narrowed }"
        title="Search in a category, a label or the archive"
      >
        <Icon icon="lucide:list-filter" />
      </div>
      <!-- The layout is on an inner element: a display class here would override DaisyUI's
           display:none, leaving the closed menu invisible but still clickable -->
      <div tabindex="0" class="dropdown-content w-64 bg-base-100 rounded-box z-30 p-3 shadow-md">
        <div class="flex flex-col gap-2">
          <select
            class="select select-sm w-full"
            aria-label="Category"
            :value="search.category ?? ''"
            @change="set({ category: ($event.target as HTMLSelectElement).value || null })"
          >
            <option value="">Any category</option>
            <option v-for="c in categories" :key="c.id" :value="c.id">
              {{ "  ".repeat(c.depth) + c.name }}
            </option>
          </select>
          <select
            class="select select-sm w-full"
            aria-label="Label"
            :value="search.label ?? ''"
            @change="set({ label: ($event.target as HTMLSelectElement).value || null })"
          >
            <option value="">Any label</option>
            <option v-for="l in labels" :key="l.id" :value="l.id">{{ l.name }}</option>
          </select>
          <select
            v-if="!archiveView"
            class="select select-sm w-full"
            aria-label="Archive"
            :value="search.archive"
            @change="set({ archive: ($event.target as HTMLSelectElement).value as ArchiveFilter })"
          >
            <option v-for="a in archiveChoices" :key="a.value" :value="a.value">{{ a.label }}</option>
          </select>
          <button
            v-if="narrowed || search.text || search.archive !== 'exclude'"
            class="btn btn-ghost btn-sm"
            @click="search = emptySearch()"
          >
            Clear search
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
