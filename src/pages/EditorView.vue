<script setup lang="ts">
import KnotEditor from "@/components/KnotEditor.vue";
import { useKnotsStore, type OpenedKnot } from "@/stores/knots";
import { isLocalId } from "@/stores/outbox";
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

const route = useRoute();
const router = useRouter();
const knots = useKnotsStore();

// /editor = new knot, /editor/:id = existing knot
const knotId = computed(() => route.params.id as string | undefined);

const state = ref<{ markdown: string; initial?: OpenedKnot["initial"] } | null>(null);
const error = ref("");

// Identifies the mounted editor; only changes when a different knot is opened
const editorKey = ref("");
let newCount = 0;
// Id of the new knot this editor just created (its URL was swapped to /editor/:id)
let adoptedId: string | undefined;

watch(
  knotId,
  async (id) => {
    error.value = "";
    // Our own /editor → /editor/:id swap: keep the mounted editor (cursor, undo, autosave)
    if (id && id === adoptedId) return;
    adoptedId = undefined;
    if (!id) {
      state.value = { markdown: "" };
      editorKey.value = `new-${++newCount}`;
      return;
    }
    editorKey.value = id;
    // Prefetched: render synchronously, so the card can morph straight into the editor
    const hit = knots.cached(id);
    if (hit) {
      state.value = hit;
      return;
    }
    state.value = null;
    try {
      state.value = await knots.prefetch(id);
    } catch (e) {
      console.error(e);
      error.value = "Couldn't open this knot.";
    }
  },
  { immediate: true },
);

// First save of a new knot, or a knot made offline getting its server id: point the URL at it,
// so reload/back reopen the same knot
function onCreated(id: string) {
  if (knotId.value && !isLocalId(knotId.value)) return;
  adoptedId = id;
  router.replace(`/editor/${id}`);
}
</script>

<template>
  <div v-if="error" class="hero h-full">
    <div role="alert" class="alert">{{ error }}</div>
  </div>
  <div v-else-if="!state" class="hero h-full">
    <span class="loading loading-spinner"></span>
  </div>
  <!-- key: a different knot gets a fresh editor and autosave state -->
  <KnotEditor
    v-else
    :key="editorKey"
    :initial-markdown="state.markdown"
    :initial="state.initial"
    @created="onCreated"
  />
</template>
