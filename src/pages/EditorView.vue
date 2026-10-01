<script setup lang="ts">
import KnotEditor from "@/components/KnotEditor.vue";
import type { AutosaveInitial } from "@/composables/useAutosave";
import { apiGet, KNOT_URL } from "@/lib/api";
import {
  decryptAttributes,
  decryptContent,
  unwrapKnotKey,
  type KnotAttributesRow,
} from "@/lib/knotCrypto";
import { useSessionStore } from "@/stores/session";
import type { Knot } from "@/types/globals";
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";

const route = useRoute();
const session = useSessionStore();

// /editor = new knot, /editor/:id = existing knot
const knotId = computed(() => route.params.id as string | undefined);

const state = ref<{ markdown: string; initial?: AutosaveInitial } | null>(null);
const error = ref("");

async function load(id: string) {
  const masterKey = session.masterKey;
  if (!masterKey) throw new Error("No master key");
  const [knot, attrs] = await Promise.all([
    apiGet<Knot>(`${KNOT_URL}/${id}`),
    apiGet<KnotAttributesRow>(`${KNOT_URL}/${id}/attr`).catch(() => null), // may not exist yet
  ]);
  const knotKey = unwrapKnotKey(knot, masterKey);
  let meta = null;
  if (attrs) {
    const { color, pinned, pinOrder } = decryptAttributes(attrs, masterKey);
    meta = { color, pinned, pinOrder };
  }
  return { markdown: decryptContent(knot, knotKey), initial: { doc: knot, knotKey, meta } };
}

watch(
  knotId,
  async (id) => {
    state.value = null;
    error.value = "";
    try {
      state.value = id ? await load(id) : { markdown: "" };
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
  <KnotEditor
    v-else
    :key="knotId ?? 'new'"
    :initial-markdown="state.markdown"
    :initial="state.initial"
  />
</template>
