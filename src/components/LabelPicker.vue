<script setup lang="ts">
import { swatchOf, useTaxonomy } from "@/composables/useTaxonomy";
import { Icon } from "@iconify/vue/offline";
import { computed, ref, useTemplateRef } from "vue";

// Keep's "Label note": filter or name a new label, tick the ones the knot has
const model = defineModel<string[]>({ required: true });

const { labels, createLabel } = useTaxonomy();
const query = ref("");
const error = ref("");
const input = useTemplateRef<HTMLInputElement>("input");

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  return q ? labels.value.filter((l) => l.name.toLowerCase().includes(q)) : labels.value;
});
// Offered when no label has exactly this name
const canCreate = computed(() => {
  const q = query.value.trim().toLowerCase();
  return !!q && !labels.value.some((l) => l.name.toLowerCase() === q);
});

function toggle(id: string) {
  model.value = model.value.includes(id) ? model.value.filter((l) => l !== id) : [...model.value, id];
}

async function create() {
  const name = query.value.trim();
  if (!name) return;
  error.value = "";
  // The Create button goes away once the new one exists: focus moves here first, or a menu
  // would close
  input.value?.focus();
  try {
    const id = await createLabel(name);
    if (!model.value.includes(id)) model.value = [...model.value, id];
    query.value = "";
  } catch {
    error.value = "Couldn't create the label.";
  }
}

// Enter: create the typed label, or tick the only match
function onEnter() {
  if (canCreate.value) return create();
  if (filtered.value.length === 1) toggle(filtered.value[0]!.id);
}
</script>

<template>
  <div class="flex flex-col gap-2" data-picker="labels">
    <label class="input input-sm w-full">
      <Icon icon="lucide:search" class="opacity-50" />
      <input ref="input" v-model="query" type="text" placeholder="Enter label name" @keydown.enter.prevent="onEnter" />
    </label>
    <ul class="max-h-56 overflow-auto">
      <li v-for="l in filtered" :key="l.id">
        <label class="flex items-center gap-2 rounded px-1 py-1 cursor-pointer hover:bg-base-content/5">
          <input
            type="checkbox"
            class="checkbox checkbox-sm"
            :checked="model.includes(l.id)"
            @change="toggle(l.id)"
          />
          <span class="size-2 rounded-full shrink-0" :class="swatchOf(l.color) ?? 'bg-base-content/20'"></span>
          <span class="truncate text-sm">{{ l.name }}</span>
        </label>
      </li>
      <li v-if="!filtered.length && !canCreate" class="px-1 py-1 text-sm text-base-content/50">
        No labels yet.
      </li>
    </ul>
    <button v-if="canCreate" class="btn btn-ghost btn-sm justify-start" @click="create">
      <Icon icon="lucide:plus" />
      <span class="truncate">Create "{{ query.trim() }}"</span>
    </button>
    <p v-if="error" class="text-xs text-error">{{ error }}</p>
  </div>
</template>
