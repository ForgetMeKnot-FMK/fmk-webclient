<script setup lang="ts">
import { cleanTag, useTaxonomy } from "@/composables/useTaxonomy";
import { Icon } from "@iconify/vue/offline";
import { computed, ref, useId } from "vue";

// Free-form tags: type and press Enter (or a comma); Backspace on an empty field removes the last
const model = defineModel<string[]>({ required: true });
// Without the field, only the chips show (they can still be removed)
const { showInput = true } = defineProps<{ showInput?: boolean }>();

const { allTags } = useTaxonomy();
const draft = ref("");
const listId = useId();
const suggestions = computed(() => allTags.value.filter((t) => !model.value.includes(t)));

function add() {
  const tag = cleanTag(draft.value.replace(/,/g, ""));
  draft.value = "";
  if (tag && !model.value.includes(tag)) model.value = [...model.value, tag];
}
const remove = (tag: string) => (model.value = model.value.filter((t) => t !== tag));

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Enter" || e.key === ",") {
    e.preventDefault();
    add();
  } else if (e.key === "Backspace" && !draft.value && model.value.length) {
    model.value = model.value.slice(0, -1);
  }
}
</script>

<template>
  <div class="flex flex-col gap-2" data-picker="tags">
    <div v-if="model.length" class="flex flex-wrap gap-1">
      <span v-for="t in model" :key="t" class="knot-chip">
        #{{ t }}
        <button
          class="btn btn-ghost btn-xs btn-circle -mr-1 size-4 min-h-0"
          :title="`Remove #${t}`"
          @click="remove(t)"
        >
          <Icon icon="lucide:x" class="size-3" />
        </button>
      </span>
    </div>
    <label v-if="showInput" class="input input-sm w-full">
      <Icon icon="lucide:hash" class="opacity-50" />
      <input
        v-model="draft"
        type="text"
        placeholder="Add a stitch"
        :list="listId"
        enterkeyhint="done"
        @keydown="onKeydown"
        @change="add"
      />
    </label>
    <datalist :id="listId">
      <option v-for="t in suggestions" :key="t" :value="t"></option>
    </datalist>
  </div>
</template>
