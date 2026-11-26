<script setup lang="ts">
import { useTaxonomy } from "@/composables/useTaxonomy";
import { emptySearch, type ArchiveFilter, type KnotSearch } from "@/lib/knotSearch";
import { useSearchStore } from "@/stores/search";
import { Icon } from "@iconify/vue/offline";
import { onKeyStroke } from "@vueuse/core";
import { computed, toRef, useTemplateRef } from "vue";
import { useRoute } from "vue-router";

const search = toRef(useSearchStore(), "search");
const { hotkey = false } = defineProps<{ hotkey?: boolean }>();

const { categories, labels } = useTaxonomy();
const input = useTemplateRef<HTMLInputElement>("input");
const route = useRoute();
const archiveView = computed(() => route.query.archive === "1");

const narrowed = computed(
  () =>
    !!search.value.category ||
    !!search.value.label ||
    (!archiveView.value && search.value.archive !== "exclude"),
);

const archiveChoices: { value: ArchiveFilter; label: string }[] = [
  { value: "exclude", label: "Exclude archived knots" },
  { value: "include", label: "Include archived knots" },
  { value: "only", label: "Only archived knots" },
];

onKeyStroke(
  (e) => hotkey && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k",
  (e) => {
    e.preventDefault();
    input.value?.focus();
    input.value?.select();
  },
);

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
      <input ref="input" type="search" placeholder="Search, or #stitch" :value="search.text"
        @input="set({ text: ($event.target as HTMLInputElement).value })" @keydown.esc.stop="onEscape" />
      <kbd v-if="hotkey" class="kbd kbd-sm max-sm:hidden">Ctrl K</kbd>
    </label>

    <div class="dropdown dropdown-end">
      <div tabindex="0" role="button" class="btn btn-ghost btn-square" :class="{ 'btn-active': narrowed }"
        title="Search in a basket, a ribbon or the archive">
        <Icon icon="lucide:list-filter" />
      </div>
      <div tabindex="0" class="dropdown-content w-64 bg-base-100 rounded-box z-30 p-3 shadow-md">
        <div class="flex flex-col gap-2">
          <select class="select select-sm w-full" aria-label="Basket" :value="search.category ?? ''"
            @change="set({ category: ($event.target as HTMLSelectElement).value || null })">
            <option value="">Any basket</option>
            <option v-for="c in categories" :key="c.id" :value="c.id">
              {{ "  ".repeat(c.depth) + c.name }}
            </option>
          </select>
          <select class="select select-sm w-full" aria-label="Ribbon" :value="search.label ?? ''"
            @change="set({ label: ($event.target as HTMLSelectElement).value || null })">
            <option value="">Any ribbon</option>
            <option v-for="l in labels" :key="l.id" :value="l.id">{{ l.name }}</option>
          </select>
          <select v-if="!archiveView" class="select select-sm w-full" aria-label="Archive" :value="search.archive"
            @change="set({ archive: ($event.target as HTMLSelectElement).value as ArchiveFilter })">
            <option v-for="a in archiveChoices" :key="a.value" :value="a.value">{{ a.label }}</option>
          </select>
          <button v-if="narrowed || search.text || search.archive !== 'exclude'" class="btn btn-ghost btn-sm"
            @click="search = emptySearch()">
            Clear search
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
