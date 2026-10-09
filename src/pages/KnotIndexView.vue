<script setup lang="ts">
import KnotCard from "@/components/KnotCard.vue";
import IndexBreadcrumbs from "@/components/IndexBreadcrumbs.vue";
import KnotInfoDialog from "@/components/KnotInfoDialog.vue";
import KnotLoader from "@/components/KnotLoader.vue";
import KnotSearchBar from "@/components/KnotSearchBar.vue";
import RopeLine from "@/components/RopeLine.vue";
import KnotSidebar from "@/components/KnotSidebar.vue";
import NewKnotFab from "@/components/NewKnotFab.vue";
import NewKnotMenu from "@/components/NewKnotMenu.vue";
import SearchSkeleton from "@/components/SearchSkeleton.vue";
import SelectionBar from "@/components/SelectionBar.vue";
import VirtualMasonry from "@/components/VirtualMasonry.vue";
import TrashList from "@/components/TrashList.vue";
import { useArrowNavigation } from "@/composables/useArrowNavigation";
import { dragOptions as longPressDragOptions } from "@/composables/useLongPress";
import { useTaxonomy } from "@/composables/useTaxonomy";
import { metaOf, type KnotMeta } from "@/lib/FMK/crypto";
import { dropOrders, orderOf } from "@/lib/knotOrder";
import { buildSearchIndex, searchMatcher } from "@/lib/knotSearch";
import { addStarterKnots } from "@/lib/starterKnots";
import { useMasonryColumns } from "@/lib/masonry";
import { useKnotsStore, type KnotCardData } from "@/stores/knots";
import { useSearchStore } from "@/stores/search";
import { useSyncStore } from "@/stores/sync";
import { useToastsStore } from "@/stores/toasts";
import { onKeyStroke, useMediaQuery } from "@vueuse/core";
import { computed, onMounted, provide, reactive, ref, useTemplateRef, watch } from "vue";
import { useRoute } from "vue-router";

const knots = useKnotsStore();
const sync = useSyncStore();
// Keep-style masonry: columns for the width available
const area = useTemplateRef<HTMLElement>("area");
// The scrolling element: VirtualMasonry renders only the cards in its view
provide("knotsScroller", useTemplateRef<HTMLElement>("scroller"));
const layout = useMasonryColumns(area);
// Arrow keys move between the cards (by where they are on screen); Enter opens one
useArrowNavigation(area, "[data-knot-link]");
const loading = ref(!knots.loaded);
// Only when the knots couldn't load: failed actions show a toast
const error = ref("");
const toasts = useToastsStore();

// Cached cards render instantly (needed for the editor → card morph on return);
// the list is then brought up to date in the background (everything on the first visit,
// then only what changed)
onMounted(async () => {
  try {
    await sync.pull();
  } catch {
    if (!knots.loaded) error.value = "Couldn't load your knots. The thread to the server came undone.";
  } finally {
    loading.value = false;
  }
});

// The example knots, offered while the account has none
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

// --- Sidebar (DaisyUI drawer): icons only on large screens until expanded, an overlay below ---
const DRAWER = "knots-drawer"; // the toggle's id; App.vue's phone button points to it too
const drawerOpen = ref(false);
const large = useMediaQuery("(min-width: 64rem)"); // Tailwind's lg
const route = useRoute();
// Picking a filter closes the overlay (the expanded sidebar on large screens stays)
watch(
  () => route.query,
  () => !large.value && (drawerOpen.value = false),
);

// The filter, from the URL: ?category=<id> (with its subcategories) or "none", ?label=<id>,
// ?tag=<name>, ?archive=1 (archived knots only), or ?trash=1 (a different list: TrashList)
const { categoryPath, withSubcategories } = useTaxonomy();
const trash = computed(() => route.query.trash === "1");
const archiveView = computed(() => route.query.archive === "1");
// The search bar narrows the sidebar's filter further (both must match)
// Applied a moment after typing stops (see stores/search.ts)
const searchStore = useSearchStore();
const searchIndex = computed(() => buildSearchIndex(knots.cards));
const searchMatches = computed(() => {
  const { category } = searchStore.applied;
  // Elsewhere, archived knots show only when the search asks for them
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

// Keep-style sections, each in its own manual order (highest first): pinned, then the rest
const section = (isPinned: boolean) =>
  knots.cards
    .filter((c) => c.pinned === isPinned && matches.value(c))
    .sort((a, b) => orderOf(b) - orderOf(a));
const pinned = computed(() => section(true));
const others = computed(() => section(false));

// --- Multi-select (hold, Ctrl/Cmd+click; click toggles while selecting) ---
const selected = reactive(new Set<string>());
const selecting = computed(() => selected.size > 0); // the bar hides once nothing is selected
// In on-screen order, so bulk pinning keeps the order you see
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
// Knots that change section land on top of it, keeping their on-screen order
function pinSelected(pin: boolean) {
  const now = Date.now();
  return bulk((c, i) => ({
    ...metaOf(c),
    pinned: pin,
    order: c.pinned === pin ? c.order : now - i,
  }));
}
const colorSelected = (color: string | null) => bulk((c) => ({ ...metaOf(c), color }));
// Archived (or taken out) knots are unpinned, and land on top of their new list in on-screen order
function archiveSelected(archived: boolean) {
  const now = Date.now();
  return bulk((c, i) => ({ ...metaOf(c), archived, pinned: false, order: now - i }));
}

// --- Info dialog: from a card's menu, or the selection bar with one knot selected ---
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

// Each section is its own list: cards reorder within it, never across (pinning is a button).
// A hold selects first; moving on drags (useLongPress) and ends the selection
const dragOptions = {
  dragClass: "rotate-2",
  fallbackClass: "knot-drag-float", // the copy under the finger (touch; main.css)
  ...longPressDragOptions,
};

// While dragging (VirtualMasonry), the dragged card shows as an empty slot (KnotCard's dropSlot)
// and the card it would take the place of gets a ring. Bound through Vue rather than Sortable's
// ghostClass: clearing the selection re-renders the card, and would wipe a class Sortable added

// Fires once the card actually moves (not on the hold): the press was meant as a drag
function onDragStart() {
  clearSelection();
}

// Some browsers fire a click on the card when it's released; swallow that one click so it doesn't open
let justDragged = false;
function onDragEnd() {
  justDragged = true;
  setTimeout(() => (justDragged = false));
}
function blockClickAfterDrag(e: MouseEvent) {
  if (!justDragged) return;
  e.preventDefault(); // RouterLink ignores prevented clicks
  e.stopPropagation();
}

/**
 * Saves a drop: the moved card gets an order between its new neighbours (one
 * save). When that gap is used up, the section is renumbered (see `dropOrders`).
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
  <!-- No top padding: the sticky header would stick below it, leaving a gap cards show through.
       Phones: no header (the floating button creates knots) except the selection bar while selecting,
       laid over the app bar like Keep's (same height), so the cards never shift under a holding finger;
       room at the bottom so the button doesn't cover the last cards -->
  <div class="drawer lg:drawer-open h-full">
    <input :id="DRAWER" v-model="drawerOpen" type="checkbox" class="drawer-toggle" />
    <div
      ref="scroller"
      class="drawer-content min-w-0 h-full overflow-auto px-4 pb-4 max-sm:pt-4 max-sm:pb-24"
    >
      <div
        class="sticky top-0 z-20 -mx-4 px-4 pt-4 pb-2 bg-base-100 max-sm:fixed max-sm:inset-x-0 max-sm:z-40 max-sm:mx-0 max-sm:min-h-18 max-sm:py-3 max-sm:bg-base-200"
        :class="{ 'max-sm:hidden': !selecting }"
      >
        <!-- Same width as the cards below, so the header lines up with them -->
        <div class="h-12" :style="layout.boardStyle">
          <SelectionBar
            v-if="selecting"
            :count="selected.size"
            :all-pinned="allPinned"
            :all-archived="allArchived"
            @clear="clearSelection"
            @pin="pinSelected"
            @color="colorSelected"
            @archive="archiveSelected"
            @delete="deleteSelected"
            @organize="organizeSelected"
          />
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
      <!-- Phones have no header (except while selecting): the breadcrumbs go here -->
      <IndexBreadcrumbs class="sm:hidden -mt-2 mb-2" />
      <KnotSearchBar v-if="!trash" class="sm:hidden mb-4" />
      <TrashList v-if="trash" />
      <!-- A new account: how to start, and the example knots on offer -->
      <div
        v-else-if="!loading && !error && !knots.cards.length && !archiveView"
        class="hero py-16"
        data-empty-index
      >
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

      <!-- Measured even in the trash: the header above lines up with it. The top padding keeps
           the first row's selection ring and tick (just outside each card) clear of the header -->
      <div ref="area" class="sm:pt-3">
        <div v-show="!trash" class="relative" :style="layout.boardStyle">
          <!-- While a search is pending: placeholders over the grid -->
          <SearchSkeleton :grid-style="layout.gridStyle" />
          <div>
            <section v-if="pinned.length" class="mb-6">
              <!-- A rope runs from the heading to the right edge (docs/plans/knot-motifs.md) -->
              <h2 class="flex items-center gap-3 text-sm font-semibold text-soft mb-2">
                Pinned <RopeLine class="min-w-0 flex-1 text-base-content/30" />
              </h2>
              <div @click.capture="blockClickAfterDrag">
                <VirtualMasonry
                  :items="pinned"
                  :columns="layout.columns"
                  :gap="layout.gap"
                  :card-width="layout.cardWidth"
                  :drag-options="dragOptions"
                  @start="onDragStart"
                  @end="onDragEnd"
                  @reorder="onReorder"
                >
                  <template #default="{ item: c, dragging, target }">
                    <KnotCard
                      :card="c"
                      draggable
                      :selected="selected.has(c.id)"
                      :selecting="selecting"
                      :drop-slot="dragging"
                      :class="{ 'ring-2 ring-primary/60': target }"
                      @toggle="toggle(c.id)"
                      @update:meta="(m) => updateMeta(c, m)"
                      @info="infoId = c.id"
                    />
                  </template>
                </VirtualMasonry>
              </div>
            </section>

            <section v-if="others.length" class="mb-6">
              <h2
                v-if="pinned.length"
                class="flex items-center gap-3 text-sm font-semibold text-soft mb-2"
              >
                Others <RopeLine class="min-w-0 flex-1 text-base-content/30" />
              </h2>
              <div @click.capture="blockClickAfterDrag">
                <VirtualMasonry
                  :items="others"
                  :columns="layout.columns"
                  :gap="layout.gap"
                  :card-width="layout.cardWidth"
                  :drag-options="dragOptions"
                  @start="onDragStart"
                  @end="onDragEnd"
                  @reorder="onReorder"
                >
                  <template #default="{ item: c, dragging, target }">
                    <KnotCard
                      :card="c"
                      draggable
                      :selected="selected.has(c.id)"
                      :selecting="selecting"
                      :drop-slot="dragging"
                      :class="{ 'ring-2 ring-primary/60': target }"
                      @toggle="toggle(c.id)"
                      @update:meta="(m) => updateMeta(c, m)"
                      @info="infoId = c.id"
                    />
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

      <KnotInfoDialog
        :card="infoCard"
        @update:meta="(m) => infoCard && updateMeta(infoCard, m)"
        @close="infoId = null"
      />

      <!-- Hidden while selecting, like Keep -->
      <NewKnotFab v-if="!selecting" />
    </div>
    <KnotSidebar :drawer="DRAWER" />
  </div>
</template>
