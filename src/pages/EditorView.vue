<script setup lang="ts">
import KnotEditor from "@/components/KnotEditor.vue";
import { useKnotsStore, type OpenedKnot } from "@/stores/knots";
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";

const route = useRoute();
const knots = useKnotsStore();

// /editor = new knot, /editor/:id = existing knot
const knotId = computed(() => route.params.id as string | undefined);

const state = ref<{ markdown: string; initial?: OpenedKnot["initial"] } | null>(null);
const error = ref("");

watch(
  knotId,
  async (id) => {
    error.value = "";
    if (!id) {
      state.value = { markdown: "" };
      return;
    }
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
</script>

<template>
  <div v-if="error" class="hero h-full">
    <div role="alert" class="alert">{{ error }}</div>
  </div>
  <div v-else-if="!state" class="hero h-full">
    <span class="loading loading-spinner"></span>
  </div>
  <!-- key: a different knot gets a fresh editor and autosave state -->
  <KnotEditor v-else :key="knotId ?? 'new'" :initial-markdown="state.markdown" :initial="state.initial" />
</template>
