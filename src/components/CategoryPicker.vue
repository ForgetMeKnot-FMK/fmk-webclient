<script setup lang="ts">
import { useTaxonomy } from "@/composables/useTaxonomy";
import { Icon } from "@iconify/vue/offline";
import { computed, ref, useTemplateRef } from "vue";

// One category per knot, picked from the tree; "/" in a new name nests it ("Life / Garden")
const model = defineModel<string | null>({ required: true });

const { categories, createCategory } = useTaxonomy();
const query = ref("");
const error = ref("");
const input = useTemplateRef<HTMLInputElement>("input");

const pathText = (path: string[]) => path.join(" / ");
const normalized = (s: string) =>
  s
    .split("/")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .join(" / ");

// While filtering, matches show with their full path instead of indented
const filtered = computed(() => {
  const q = normalized(query.value);
  return q ? categories.value.filter((c) => pathText(c.path).toLowerCase().includes(q)) : categories.value;
});
const canCreate = computed(() => {
  const q = normalized(query.value);
  return !!q && !categories.value.some((c) => pathText(c.path).toLowerCase() === q);
});

async function create() {
  error.value = "";
  // The Create button goes away once the new one exists: focus moves here first, or a menu
  // would close
  input.value?.focus();
  try {
    const id = await createCategory(query.value);
    if (id) model.value = id;
    query.value = "";
  } catch {
    error.value = "Couldn't create the category.";
  }
}

function onEnter() {
  if (canCreate.value) return create();
  if (filtered.value.length === 1) model.value = filtered.value[0]!.id;
}
</script>

<template>
  <div class="flex flex-col gap-2" data-picker="category">
    <label class="input input-sm w-full">
      <Icon icon="lucide:search" class="opacity-50" />
      <input
        ref="input"
        v-model="query"
        type="text"
        placeholder="Find or create (a / b nests)"
        @keydown.enter.prevent="onEnter"
      />
    </label>
    <ul class="max-h-56 overflow-auto">
      <li v-if="!query.trim()">
        <button
          class="flex w-full items-center gap-2 rounded px-1 py-1 text-sm hover:bg-base-content/5"
          @click="model = null"
        >
          <Icon icon="lucide:check" :class="{ invisible: model !== null }" />
          <span class="text-base-content/60">No category</span>
        </button>
      </li>
      <li v-for="c in filtered" :key="c.id">
        <button
          class="flex w-full items-center gap-2 rounded px-1 py-1 text-sm text-left hover:bg-base-content/5"
          :style="{ paddingLeft: query.trim() ? undefined : `${0.25 + c.depth}rem` }"
          @click="model = c.id"
        >
          <Icon icon="lucide:check" class="shrink-0" :class="{ invisible: model !== c.id }" />
          <Icon icon="lucide:folder" class="shrink-0 opacity-50" />
          <span class="truncate">{{ query.trim() ? pathText(c.path) : c.name }}</span>
        </button>
      </li>
    </ul>
    <button v-if="canCreate" class="btn btn-ghost btn-sm justify-start" @click="create">
      <Icon icon="lucide:folder-plus" />
      <span class="truncate">Create "{{ query.trim() }}"</span>
    </button>
    <p v-if="error" class="text-xs text-error">{{ error }}</p>
  </div>
</template>
