<script setup lang="ts">
import IndexBreadcrumbs from "@/components/IndexBreadcrumbs.vue";
import KnotCard from "@/components/KnotCard.vue";
import KnotInfoDialog from "@/components/KnotInfoDialog.vue";
import KnotLoader from "@/components/KnotLoader.vue";
import KnotSearchBar from "@/components/KnotSearchBar.vue";
import KnotSidebar from "@/components/KnotSidebar.vue";
import NewKnotFab from "@/components/NewKnotFab.vue";
import NewKnotMenu from "@/components/NewKnotMenu.vue";
import RopeLine from "@/components/RopeLine.vue";
import SearchSkeleton from "@/components/SearchSkeleton.vue";
import SelectionBar from "@/components/SelectionBar.vue";
import TrashList from "@/components/TrashList.vue";
import VirtualMasonry from "@/components/VirtualMasonry.vue";
import { useArrowNavigation } from "@/composables/useArrowNavigation";
import { dragOptions as longPressDragOptions } from "@/composables/useLongPress";
import { useTaxonomy } from "@/composables/useTaxonomy";
import { metaOf, type KnotMeta } from "@/lib/FMK/crypto";
import { dropOrders, orderOf } from "@/lib/knotOrder";
import { buildSearchIndex, searchMatcher } from "@/lib/knotSearch";
import { useMasonryColumns } from "@/lib/masonry";
import { addStarterKnots } from "@/lib/starterKnots";
import { useKnotsStore, type KnotCardData } from "@/stores/knots";
import { useSearchStore } from "@/stores/search";
import { useSyncStore } from "@/stores/sync";
import { useToastsStore } from "@/stores/toasts";
import { onKeyStroke, useMediaQuery } from "@vueuse/core";
import { computed, onMounted, provide, reactive, ref, useTemplateRef, watch } from "vue";
import { useRoute } from "vue-router";

const knots = useKnotsStore();
const sync = useSyncStore();

/* Masonry layout */
const area = useTemplateRef<HTMLElement>("area");
provide("knotsScroller", useTemplateRef<HTMLElement>("scroller"));
const layout = useMasonryColumns(area);

/* Keyboard navigation */
useArrowNavigation(area, "[data-knot-link]");
const loading = ref(!knots.loaded);

/* Error toasts */
const error = ref("");
const toasts = useToastsStore();

/* First load all the cached cards, sync in the background, then update render with the diff */
onMounted(async () => {
  try {
    await sync.pull();
  } catch {
    if (!knots.loaded) {
      error.value = "Couldn't load your knots. The thread to the server came undone.";
    }
  } finally {
    loading.value = false;
  }
});

/* Example starter knots */
const addingStarters = ref(false);
async function addStarters() {
  addingStarters.value = true;
  try {
    await addStarterKnots();
  } catch {
    toasts.error("Couldn't add the example knots.");
  } finally {
    addingStarters.value = false;
  }
}

async function updateMeta(card: KnotCardData, meta: KnotMeta) {
  try {
    await knots.saveMeta(card, meta);
  } catch {
    toasts.error("Couldn't save that change. It slipped loose.");
  }
}


/* Sidebar drawer */
const DRAWER = "knots-drawer";
const drawerOpen = ref(false);
/* Tailwind `lg` */
const large = useMediaQuery("(min-width: 64rem)");
const route = useRoute();
watch(
  () => route.query,
  () => !large.value && (drawerOpen.value = false),
);

/* Filters applied via URL query params */
const { categoryPath, withSubcategories } = useTaxonomy();
const trash = computed(() => route.query.trash === "1");
const archiveView = computed(() => route.query.archive === "1");

/* Knot search */
const searchStore = useSearchStore();
const searchIndex = computed(() => buildSearchIndex(knots.cards));
const searchMatches = computed(() => {
  const { category } = searchStore.applied;
  const archive = archiveView.value ? "only" : searchStore.applied.archive;
  return searchMatcher(
    { ...searchStore.applied, archive },
    category ? withSubcategories(category) : [],
    searchIndex.value,
  );
});
const filterMatches = computed((): ((c: KnotCardData) => boolean) => {
  const { category, label, tag } = route.query;
  if (category === "none") return (c) => !categoryPath(c.category).length;
  if (typeof category === "string") {
    const ids = withSubcategories(category);
    return (c) => !!c.category && ids.includes(c.category);
  }
  if (typeof label === "string") return (c) => c.labels.includes(label);
  if (typeof tag === "string") return (c) => c.tags.includes(tag);
  return () => true;
});
const matches = computed(
  () => (c: KnotCardData) => filterMatches.value(c) && searchMatches.value(c),
);

/* Pinned/Unpinned sections */
const section = (isPinned: boolean) =>
  knots.cards
    .filter((c) => c.pinned === isPinned && matches.value(c))
    .sort((a, b) => orderOf(b) - orderOf(a));
const pinned = computed(() => section(true));
const others = computed(() => section(false));

/* Multi-select */
const selected = reactive(new Set<string>());
const selecting = computed(() => selected.size > 0);
/* Maintain order while bulk-pinning */
const selectedCards = computed(() =>
  [...pinned.value, ...others.value].filter((c) => selected.has(c.id)),
);
const allPinned = computed(() => selectedCards.value.every((c) => c.pinned));
const allArchived = computed(() => selectedCards.value.every((c) => c.archived));

function toggle(id: string) {
  if (!selected.delete(id)) selected.add(id);
}
const clearSelection = () => selected.clear();
onKeyStroke("Escape", clearSelection);

async function bulk(update: (c: KnotCardData, i: number) => KnotMeta) {
  await Promise.all(selectedCards.value.map((c, i) => updateMeta(c, update(c, i))));
  clearSelection();
}
/* For knots changing sections, the order needs to be maintained */
function pinSelected(pin: boolean) {
  const now = Date.now();
  return bulk((c, i) => ({
    ...metaOf(c),
    pinned: pin,
    order: c.pinned === pin ? c.order : now - i,
  }));
}
const colorSelected = (color: string | null) => bulk((c) => ({ ...metaOf(c), color }));

/* Archived knots are unpinned and are put at the top of the list */
function archiveSelected(archived: boolean) {
  const now = Date.now();
  return bulk((c, i) => ({ ...metaOf(c), archived, pinned: false, order: now - i }));
}

/* Knot info (properties) dialog */
const infoId = ref<string | null>(null);
const infoCard = computed(() => knots.cards.find((c) => c.id === infoId.value) ?? null);
function organizeSelected() {
  infoId.value = [...selected][0] ?? null;
  clearSelection();
}

async function deleteSelected() {
  const failed = await knots.deleteKnots([...selected]);
  clearSelection();
  if (failed) toasts.error(`Couldn't delete ${failed} knot(s). They're still tied.`);
}

/* Knot card dragging */
const dragOptions = {
  dragClass: "rotate-2",
  fallbackClass: "knot-drag-float",
  ...longPressDragOptions,
};

/* Handler called when card moves via drag (not on long-press) */
function onDragStart() {
  clearSelection();
}

/* Long-press releases will fire a click event on some browsers, so we ignore this click */
let justDragged = false;
function onDragEnd() {
  justDragged = true;
  setTimeout(() => (justDragged = false));
}
function blockClickAfterDrag(e: MouseEvent) {
  if (!justDragged) return;
  e.preventDefault();
  e.stopPropagation();
}

/**
 * Saves the new order after dragging knot cards (see `dropOrders` in `lib/knotOrder.ts`).
 *
 * @param {KnotCardData[]} list The section in its new order
 * @param {number} i The moved card's new position
 * @returns {Promise<void>} Resolves once saved (a failure shows a toast)
 */
async function onReorder(list: KnotCardData[], i: number) {
  const orders = dropOrders(list, i);
  await Promise.all(
    list
      .filter((c) => orders.has(c.id))
      .map((c) => updateMeta(c, { ...metaOf(c), order: orders.get(c.id)! })),
  );
}
</script>

<template>
  <div class="drawer lg:drawer-open h-full">
    <input :id="DRAWER" v-model="drawerOpen" type="checkbox" class="drawer-toggle" />
    <div ref="scroller" class="drawer-content min-w-0 h-full overflow-auto px-4 pb-4 max-sm:pt-4 max-sm:pb-24">
      <div
        class="sticky top-0 z-20 -mx-4 px-4 pt-4 pb-2 bg-base-100 max-sm:fixed max-sm:inset-x-0 max-sm:z-40 max-sm:mx-0 max-sm:min-h-18 max-sm:py-3 max-sm:bg-base-200"
        :class="{ 'max-sm:hidden': !selecting }">
        <div class="h-12" :style="layout.boardStyle">
          <SelectionBar v-if="selecting" :count="selected.size" :all-pinned="allPinned" :all-archived="allArchived"
            @clear="clearSelection" @pin="pinSelected" @color="colorSelected" @archive="archiveSelected"
            @delete="deleteSelected" @organize="organizeSelected" />
          <div v-else class="flex items-center justify-between gap-2">
            <IndexBreadcrumbs class="shrink" />
            <KnotSearchBar v-if="!trash" hotkey class="max-sm:hidden w-96" />
            <NewKnotMenu />
          </div>
        </div>
      </div>

      <div v-if="loading" class="flex justify-center">
        <KnotLoader class="text-base-content" />
      </div>
      <div v-else-if="error" role="alert" class="alert mb-4">{{ error }}</div>
      <IndexBreadcrumbs class="sm:hidden -mt-2 mb-2" />
      <KnotSearchBar v-if="!trash" class="sm:hidden mb-4" />
      <TrashList v-if="trash" />
      <div v-else-if="!loading && !error && !knots.cards.length && !archiveView" class="hero py-16" data-empty-index>
        <div class="hero-content flex-col text-center">
          <KnotLoader class="text-base-content" :height="40" />
          <h2 class="text-xl font-semibold">No knots yet</h2>
          <p class="max-w-sm text-soft">
            Tie your first one, or add a few examples to see what a knot can hold.
          </p>
          <div class="flex flex-wrap justify-center gap-2">
            <RouterLink to="/editor" class="btn btn-primary">Tie your first knot</RouterLink>
            <button class="btn" :disabled="addingStarters" @click="addStarters">
              <span v-if="addingStarters" class="loading loading-spinner loading-sm"></span>
              Add example knots
            </button>
          </div>
        </div>
      </div>
      <p v-else-if="!loading && !pinned.length && !others.length" class="text-soft">
        {{ archiveView ? "Nothing put away yet." : "No knots tied here yet." }}
      </p>

      <div ref="area" class="sm:pt-3">
        <div v-show="!trash" class="relative" :style="layout.boardStyle">
          <SearchSkeleton :grid-style="layout.gridStyle" />
          <div>
            <section v-if="pinned.length" class="mb-6">
              <h2 class="flex items-center gap-3 text-sm font-semibold text-soft mb-2">
                Pinned
                <RopeLine class="min-w-0 flex-1 text-base-content/30" />
              </h2>
              <div @click.capture="blockClickAfterDrag">
                <VirtualMasonry :items="pinned" :columns="layout.columns" :gap="layout.gap"
                  :card-width="layout.cardWidth" :drag-options="dragOptions" @start="onDragStart" @end="onDragEnd"
                  @reorder="onReorder">
                  <template #default="{ item: c, dragging, target }">
                    <KnotCard :card="c" draggable :selected="selected.has(c.id)" :selecting="selecting"
                      :drop-slot="dragging" :class="{ 'ring-2 ring-primary/60': target }" @toggle="toggle(c.id)"
                      @update:meta="(m) => updateMeta(c, m)" @info="infoId = c.id" />
                  </template>
                </VirtualMasonry>
              </div>
            </section>

            <section v-if="others.length" class="mb-6">
              <h2 v-if="pinned.length" class="flex items-center gap-3 text-sm font-semibold text-soft mb-2">
                Others
                <RopeLine class="min-w-0 flex-1 text-base-content/30" />
              </h2>
              <div @click.capture="blockClickAfterDrag">
                <VirtualMasonry :items="others" :columns="layout.columns" :gap="layout.gap"
                  :card-width="layout.cardWidth" :drag-options="dragOptions" @start="onDragStart" @end="onDragEnd"
                  @reorder="onReorder">
                  <template #default="{ item: c, dragging, target }">
                    <KnotCard :card="c" draggable :selected="selected.has(c.id)" :selecting="selecting"
                      :drop-slot="dragging" :class="{ 'ring-2 ring-primary/60': target }" @toggle="toggle(c.id)"
                      @update:meta="(m) => updateMeta(c, m)" @info="infoId = c.id" />
                  </template>
                </VirtualMasonry>
              </div>
            </section>
          </div>
        </div>
      </div>

      <p v-if="knots.unreadable" class="text-sm text-soft">
        {{ knots.unreadable }} knot(s) couldn't be decrypted.
      </p>

      <KnotInfoDialog :card="infoCard" @update:meta="(m) => infoCard && updateMeta(infoCard, m)"
        @close="infoId = null" />

      <!-- Hidden while in selection mode -->
      <NewKnotFab v-if="!selecting" />
    </div>
    <KnotSidebar :drawer="DRAWER" />
  </div>
</template>
