<script setup lang="ts">
import KnotCard from "@/components/KnotCard.vue";
import SelectionBar from "@/components/SelectionBar.vue";
import type { KnotMeta } from "@/lib/FMK/crypto";
import { useKnotsStore, type KnotCardData } from "@/stores/knots";
import { onKeyStroke } from "@vueuse/core";
import { computed, onMounted, reactive, ref, watch } from "vue";
import { VueDraggable, type SortableEvent } from "vue-draggable-plus";

const knots = useKnotsStore();
const loading = ref(!knots.loaded);
const error = ref("");

// Cached cards render instantly (needed for the editor → card morph on return);
// the list is then refreshed in the background
onMounted(async () => {
  try {
    await knots.loadIndex();
  } catch {
    if (!knots.loaded) error.value = "Couldn't load your knots.";
  } finally {
    loading.value = false;
  }
});

async function updateMeta(card: KnotCardData, meta: KnotMeta) {
  try {
    await knots.saveMeta(card, meta);
  } catch {
    error.value = "Couldn't save that change.";
  }
}

// Keep-style sections: pinned (highest pinOrder first), then the rest (most recent first)
const pinned = computed(() =>
  knots.cards.filter((c) => c.pinned).sort((a, b) => (b.pinOrder ?? 0) - (a.pinOrder ?? 0)),
);
const others = computed(() =>
  knots.cards.filter((c) => !c.pinned).sort((a, b) => b.updatedAt - a.updatedAt),
);

// Writable copy for drag and drop; re-synced whenever pins change
const pinnedList = ref<KnotCardData[]>([]);
watch(pinned, (p) => (pinnedList.value = [...p]), { immediate: true });

// --- Multi-select (hold, Ctrl/Cmd+click; click toggles while selecting) ---
const selected = reactive(new Set<string>());
const selecting = computed(() => selected.size > 0); // the bar hides once nothing is selected
// In on-screen order, so bulk pinning keeps the order you see
const selectedCards = computed(() =>
  [...pinnedList.value, ...others.value].filter((c) => selected.has(c.id)),
);
const allPinned = computed(() => selectedCards.value.every((c) => c.pinned));

function toggle(id: string) {
  if (!selected.delete(id)) selected.add(id);
}
const clearSelection = () => selected.clear();
onKeyStroke("Escape", clearSelection);

async function bulk(update: (c: KnotCardData, i: number) => KnotMeta) {
  await Promise.all(selectedCards.value.map((c, i) => updateMeta(c, update(c, i))));
  clearSelection();
}
// Newly pinned land on top, keeping their on-screen order
function pinSelected(pin: boolean) {
  const now = Date.now();
  return bulk((c, i) => ({
    color: c.color,
    pinned: pin,
    pinOrder: pin ? (c.pinned ? c.pinOrder : now - i) : null,
  }));
}
const colorSelected = (color: string | null) =>
  bulk((c) => ({ color, pinned: c.pinned, pinOrder: c.pinOrder }));

async function deleteSelected() {
  const failed = await knots.deleteKnots([...selected]);
  clearSelection();
  if (failed) error.value = `Couldn't delete ${failed} knot(s).`;
}

// Some browsers fire a click on the card when it's released; swallow that one click so it doesn't open
let justDragged = false;
function onDragEnd(e: SortableEvent) {
  justDragged = true;
  setTimeout(() => (justDragged = false));
  onPinnedReorder(e);
}
function blockClickAfterDrag(e: MouseEvent) {
  if (!justDragged) return;
  e.preventDefault(); // RouterLink ignores prevented clicks
  e.stopPropagation();
}

// After a drop, give only the moved card a pinOrder between its new neighbours: one save per drag
async function onPinnedReorder(e: SortableEvent) {
  const i = e.newIndex;
  if (i === undefined || i === e.oldIndex) return;
  const list = pinnedList.value;
  const card = list[i];
  if (!card) return;
  const above = list[i - 1]?.pinOrder; // higher pinOrder = earlier
  const below = list[i + 1]?.pinOrder;
  const pinOrder =
    above != null && below != null
      ? (above + below) / 2
      : above != null
        ? above - 1
        : (below ?? 0) + 1;
  await updateMeta(card, { ...card, pinOrder });
}
</script>

<template>
  <div class="h-full overflow-auto p-4">
    <div class="sticky top-0 z-20 -mx-4 px-4 py-4 bg-base-100">
      <div class="h-12">
        <SelectionBar
          v-if="selecting"
          :count="selected.size"
          :all-pinned="allPinned"
          @clear="clearSelection"
          @pin="pinSelected"
          @color="colorSelected"
          @delete="deleteSelected"
        />
        <div v-else class="flex items-center justify-between mb-4">
          <h1 class="text-2xl font-bold">Knots</h1>
          <RouterLink to="/editor" class="btn btn-sm">New knot</RouterLink>
        </div>
      </div>
    </div>

    <div v-if="loading" class="flex justify-center">
      <span class="loading loading-spinner"></span>
    </div>
    <div v-else-if="error" role="alert" class="alert mb-4">{{ error }}</div>
    <p v-if="!loading && !knots.cards.length" class="text-base-content/60">No knots yet.</p>

    <section v-if="pinnedList.length" class="mb-6">
      <h2 class="text-sm font-semibold text-base-content/60 mb-2">Pinned</h2>
      <div @click.capture="blockClickAfterDrag">
        <VueDraggable
          v-model="pinnedList"
          class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          :animation="200"
          ghost-class="opacity-30"
          chosen-class="shadow-xl"
          drag-class="rotate-2"
          :delay="150"
          :delay-on-touch-only="true"
          :disabled="selecting"
          @end="onDragEnd"
        >
          <KnotCard
            v-for="c in pinnedList"
            :key="c.id"
            :card="c"
            draggable
            :selected="selected.has(c.id)"
            :selecting="selecting"
            @toggle="toggle(c.id)"
            @update:meta="(m) => updateMeta(c, m)"
          />
        </VueDraggable>
      </div>
    </section>

    <section v-if="others.length" class="mb-6">
      <h2 v-if="pinnedList.length" class="text-sm font-semibold text-base-content/60 mb-2">
        Others
      </h2>
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <KnotCard
          v-for="c in others"
          :key="c.id"
          :card="c"
          :selected="selected.has(c.id)"
          :selecting="selecting"
          @toggle="toggle(c.id)"
          @update:meta="(m) => updateMeta(c, m)"
        />
      </div>
    </section>

    <p v-if="knots.unreadable" class="text-sm text-base-content/60">
      {{ knots.unreadable }} knot(s) couldn't be decrypted.
    </p>
  </div>
</template>
