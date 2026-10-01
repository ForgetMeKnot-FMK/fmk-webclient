<script setup lang="ts">
import { apiGet, KNOT_URL } from "@/lib/api";
import { decryptAttributes, type KnotAttributesData, type KnotAttributesRow } from "@/lib/knotCrypto";
import { useSessionStore } from "@/stores/session";
import { computed, onMounted, ref } from "vue";

type Card = KnotAttributesData & { id: string; updatedAt: number };

const session = useSessionStore();
const cards = ref<Card[]>([]);
const loading = ref(true);
const error = ref("");
const unreadable = ref(0);

// Only the small attribute rows are fetched; full knots load on open
onMounted(async () => {
  try {
    const masterKey = session.masterKey;
    if (!masterKey) throw new Error("No master key");
    const rows = await apiGet<KnotAttributesRow[]>(`${KNOT_URL}/attr`);
    for (const row of rows) {
      try {
        const attrs = decryptAttributes(row, masterKey);
        cards.value.push({ ...attrs, id: row.knot_id, updatedAt: Date.parse(row.updated_at) });
      } catch {
        unreadable.value++;
      }
    }
  } catch {
    error.value = "Couldn't load your knots.";
  } finally {
    loading.value = false;
  }
});

// Keep-style sections: pinned (by pin order), then the rest (most recent first)
const pinned = computed(() =>
  cards.value.filter((c) => c.pinned).sort((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0)),
);
const others = computed(() =>
  cards.value.filter((c) => !c.pinned).sort((a, b) => b.updatedAt - a.updatedAt),
);
const sections = computed(() =>
  [
    { label: "Pinned", items: pinned.value },
    { label: pinned.value.length ? "Others" : "", items: others.value },
  ].filter((s) => s.items.length),
);
</script>

<template>
  <div class="h-full overflow-auto p-4">
    <div class="flex items-center justify-between mb-4">
      <h1 class="text-2xl font-bold">Knots</h1>
      <RouterLink to="/editor" class="btn btn-sm">New knot</RouterLink>
    </div>

    <div v-if="loading" class="flex justify-center"><span class="loading loading-spinner"></span></div>
    <div v-else-if="error" role="alert" class="alert">{{ error }}</div>
    <p v-else-if="!cards.length" class="text-base-content/60">No knots yet.</p>

    <section v-for="s in sections" :key="s.label" class="mb-6">
      <h2 v-if="s.label" class="text-sm font-semibold text-base-content/60 mb-2">{{ s.label }}</h2>
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <RouterLink
          v-for="c in s.items"
          :key="c.id"
          :to="`/editor/${c.id}`"
          class="card card-border bg-base-100 hover:shadow-md"
        >
          <div class="card-body">
            <h3 class="card-title">{{ c.title || "Untitled" }}</h3>
            <p class="text-sm text-base-content/70 whitespace-pre-line line-clamp-6">{{ c.preview }}</p>
          </div>
        </RouterLink>
      </div>
    </section>

    <p v-if="unreadable" class="text-sm text-base-content/60">
      {{ unreadable }} knot(s) couldn't be decrypted.
    </p>
  </div>
</template>
