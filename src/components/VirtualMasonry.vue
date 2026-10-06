<script setup lang="ts" generic="T extends { id: string }">
import {
  defaultRangeExtractor,
  observeElementOffset,
  useVirtualizer,
  type PartialKeys,
  type Range,
  type VirtualizerOptions,
} from "@tanstack/vue-virtual";
import { useElementSize, useEventListener, useTimeoutFn } from "@vueuse/core";
import { VueDraggable, type SortableEvent } from "vue-draggable-plus";
import { computed, inject, nextTick, ref, useTemplateRef, watch, type Ref } from "vue";

/**
 * A Keep-style masonry list that only renders the cards near the screen
 * (@tanstack/vue-virtual, one lane per column). Cards are absolutely placed.
 *
 * 1. The virtualizer puts each card in the shortest column, and keeps the
 *    measured height of each card (by id).
 * 2. Only the cards in view, plus OVERSCAN on each side, are in the page. The
 *    card being dragged always stays, even when scrolled away.
 * 3. The list sits somewhere inside the page's scrolling element (provided as
 *    "knotsScroller"). It reports its own scroll offset: how far its top has
 *    scrolled past the top of the view. So nothing above it has to be tracked.
 * 4. With `dragOptions`, the rendered cards can be dragged (SortableJS starts
 *    the drag). Cards don't move aside during a drag (they are absolutely
 *    placed), and Sortable's own drop index assumes they do, so it isn't used:
 *    the card under the pointer is marked as the `target`, and on drop the
 *    dragged card takes its place in the full list. `reorder` gets that list
 *    and the new index; the cards then glide to their new spots.
 *
 * Example: 200 knots in 4 columns, 900px tall view: about 20 cards are visible,
 * so about 60 are in the page. Scrolling swaps them as it goes.
 */
const props = defineProps<{
  items: T[];
  columns: number;
  gap: number;
  cardWidth: number | null; // null: the columns share the width
  dragOptions?: Record<string, unknown>; // cards can be dragged
}>();
const emit = defineEmits<{
  start: [];
  end: []; // every drag, moved or not
  reorder: [list: T[], newIndex: number];
}>();
defineSlots<{ default(props: { item: T; dragging: boolean; target: boolean }): unknown }>();

const OVERSCAN = 20; // cards rendered beyond the view, before and after
const ESTIMATE = 160; // px, until a card is measured
const REFLOW_MS = 300; // cards glide to their new columns when the column count changes

const scroller = inject<Readonly<Ref<HTMLElement | null>>>("knotsScroller", ref(null));
const root = useTemplateRef<HTMLElement>("root");
const { width } = useElementSize(root);
const columnWidth = computed(
  () => props.cardWidth ?? (width.value - props.gap * (props.columns - 1)) / props.columns,
);

// How far this list's top has scrolled past the top of the view (negative: still below it)
const listOffset = () =>
  scroller.value && root.value
    ? scroller.value.getBoundingClientRect().top - root.value.getBoundingClientRect().top
    : 0;
let reportOffset = () => {};

const draggingId = ref<string | null>(null);
const targetId = ref<string | null>(null);

// Each card's last measured height, by id. The virtualizer drops its own heights when the column
// count changes, and the cards don't resize then, so nothing measures them again: without this
// they would fall back to ESTIMATE and overlap
const heights = new Map<string, number>();

type Options = PartialKeys<
  VirtualizerOptions<HTMLElement, HTMLElement>,
  "observeElementRect" | "scrollToFn"
>;
const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(
  computed((): Options => ({
    count: props.items.length,
    getScrollElement: () => scroller.value,
    getItemKey: (i: number) => props.items[i]!.id,
    estimateSize: (i: number) => heights.get(props.items[i]!.id) ?? ESTIMATE,
    // Heights come from the ResizeObserver, all at once after layout. Reading each new card's
    // height as it is added would make the browser restyle the page once per card
    measureElement: (el, entry, instance) => {
      const key = String(instance.options.getItemKey(instance.indexFromElement(el)));
      const box = entry?.borderBoxSize?.[0];
      const size = box
        ? Math.round(box.blockSize)
        : (instance.itemSizeCache.get(key) ?? heights.get(key) ?? ESTIMATE);
      heights.set(key, size);
      return size;
    },
    overscan: OVERSCAN,
    lanes: props.columns,
    laneAssignmentMode: "measured",
    gap: props.gap,
    // The dragged card stays rendered, in its place in the order
    rangeExtractor: (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      const dragged = props.items.findIndex((c) => c.id === draggingId.value);
      if (dragged >= 0 && !indexes.includes(dragged)) indexes.push(dragged);
      return indexes.sort((a, b) => a - b);
    },
    observeElementOffset: (instance, cb) => {
      reportOffset = () => cb(listOffset(), false);
      reportOffset();
      return observeElementOffset(instance, (_, isScrolling) => cb(listOffset(), isScrolling));
    },
  })),
);
const rows = computed(() => virtualizer.value.getVirtualItems());

// A filtered or reordered list: index → column guesses are stale, but heights (by id, kept in
// `heights`) are not
watch(
  () => props.items.map((c) => c.id).join(),
  async () => {
    virtualizer.value.measure();
    await nextTick();
    reportOffset(); // things above may have moved too
  },
);

// The rendered cards, in order; SortableJS reorders this list
const rendered = ref([]) as Ref<T[]>; // (a plain ref<T[]> would unwrap T)
watch(rows, (r) => (rendered.value = r.map((row) => props.items[row.index]!)), {
  immediate: true,
});

const reflowing = ref(false);
const { start: endReflow } = useTimeoutFn(() => (reflowing.value = false), REFLOW_MS, {
  immediate: false,
});
function reflow() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  reflowing.value = true;
  endReflow();
}
watch(() => props.columns, reflow);

const measure = (el: unknown) => el && virtualizer.value.measureElement(el as HTMLElement);

function onStart(e: SortableEvent) {
  draggingId.value = e.oldIndex === undefined ? null : (rendered.value[e.oldIndex]?.id ?? null);
  emit("start");
}

// While dragging: the card under the pointer (mouse drags fire dragover, touch drags pointer
// and touch moves; Sortable's floating copy lets the pointer through)
useEventListener(
  document,
  ["dragover", "pointermove", "touchmove"],
  (e: Event) => {
    if (!draggingId.value) return;
    const at = "touches" in e ? (e as TouchEvent).touches[0] : (e as PointerEvent);
    if (!at) return;
    const hit = document
      .elementFromPoint(at.clientX, at.clientY)
      ?.closest<HTMLElement>("[data-key]");
    if (hit && root.value?.contains(hit)) targetId.value = hit.dataset.key ?? null;
  },
  { passive: true },
);

/**
 * Ends a drag. The dragged card takes the target's place: after it when moving
 * down the list, before it when moving up. Either way that is the target's own
 * index in the full list (an array move).
 *
 * Example: in A B C D E, dragging B onto D gives A C D B E.
 *
 * Emits `end` for every drag, and `reorder` with the new list and index when the
 * card moved.
 */
function onEnd() {
  const [dragged, target] = [draggingId.value, targetId.value];
  draggingId.value = null;
  targetId.value = null;
  emit("end");
  const from = props.items.findIndex((c) => c.id === dragged);
  const to = props.items.findIndex((c) => c.id === target);
  if (from < 0 || to < 0 || from === to) return;
  const list = props.items.filter((c) => c.id !== dragged);
  list.splice(to, 0, props.items[from]!);
  reflow();
  emit("reorder", list, to);
}
</script>

<template>
  <div ref="root" class="relative" :style="{ height: `${virtualizer.getTotalSize()}px` }">
    <VueDraggable
      v-model="rendered"
      v-bind="dragOptions"
      :disabled="!dragOptions"
      :animation="0"
      class="absolute inset-0"
      @start="onStart"
      @end="onEnd"
    >
      <div
        v-for="row in rows"
        :key="String(row.key)"
        :ref="measure"
        :data-index="row.index"
        :data-key="row.key"
        class="absolute"
        :class="{ 'transition-[top,left] duration-300': reflowing }"
        :style="{
          top: `${row.start}px`,
          left: `${row.lane * (columnWidth + gap)}px`,
          width: `${columnWidth}px`,
        }"
      >
        <slot
          :item="items[row.index]!"
          :dragging="draggingId === row.key"
          :target="!!draggingId && targetId === row.key && draggingId !== row.key"
        />
      </div>
    </VueDraggable>
  </div>
</template>
