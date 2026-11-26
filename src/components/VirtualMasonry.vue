<script setup lang="ts" generic="T extends { id: string }">
import {
  defaultRangeExtractor,
  observeElementOffset,
  useVirtualizer,
  Virtualizer,
  type PartialKeys,
  type Range,
  type VirtualizerOptions,
} from "@tanstack/vue-virtual";
import { useElementSize, useEventListener, useTimeoutFn } from "@vueuse/core";
import { computed, inject, nextTick, ref, useTemplateRef, watch, type Ref } from "vue";
import { VueDraggable, type SortableEvent } from "vue-draggable-plus";

/* Knot card index's masonry grid using Tanstack's Virtual */
const props = defineProps<{
  items: T[];
  columns: number;
  gap: number;
  /* `null` when widths are the same for all columns */
  cardWidth: number | null;
  dragOptions?: Record<string, unknown>;
}>();

const emit = defineEmits<{
  start: [];
  end: [];
  reorder: [list: T[], newIndex: number];
}>();

defineSlots<{ default(props: { item: T; dragging: boolean; target: boolean }): unknown }>();

/* Cards loaded above and below the view */
const OVERSCAN = 20;

/* Card height estimate before measuring */
const ESTIMATE = 160;

/* Card reposition animation duration when its column changes */
const REFLOW_MS = 300;

const scroller = inject<Readonly<Ref<HTMLElement | null>>>("knotsScroller", ref(null));
const root = useTemplateRef<HTMLElement>("root");
const { width } = useElementSize(root);
const columnWidth = computed(
  () => props.cardWidth ?? (width.value - props.gap * (props.columns - 1)) / props.columns,
);

/* How far the current scroll went above the top. If negative, it means we are still below it */
const listOffset = () =>
  scroller.value && root.value
    ? scroller.value.getBoundingClientRect().top - root.value.getBoundingClientRect().top
    : 0;

let reportOffset = () => { };

const draggingId = ref<string | null>(null);
const targetId = ref<string | null>(null);

/* Measured heights (in px) mapped to knot cards by their ID */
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

    /**
     * Measures the height of an element through the ResizeObserver.
     *
     * @param {HTMLElement} el The DOM element
     * @param {ResizeObserverEntry | undefined} entry The ResizeObserver entry
     * @param {Virtualizer<HTMLElement, HTMLElement>} instance The Virtualizer
     * @returns {number} T
     */
    measureElement: (
      el: HTMLElement,
      entry: ResizeObserverEntry | undefined,
      instance: Virtualizer<HTMLElement, HTMLElement>
    ): number => {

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

watch(
  () => props.items.map((c) => c.id).join(),
  async () => {
    virtualizer.value.measure();
    await nextTick();
    /* In case things above have moved */
    reportOffset();
  },
);

/* Card list for Sortable */
const rendered = ref([]) as Ref<T[]>;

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

/**
 * Reading each card's height upon addition will make the browser restyle
 * the page once per card. So we need to measure all the heights at once after
 * the layout is made.
 */
const measure = (el: unknown) => el && virtualizer.value.measureElement(el as HTMLElement);

function onStart(e: SortableEvent) {
  draggingId.value = e.oldIndex === undefined ? null : (rendered.value[e.oldIndex]?.id ?? null);
  emit("start");
}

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
 * Ends a card drag, will reposition cards to make room, using the `reorder` event.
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
    <VueDraggable v-model="rendered" v-bind="dragOptions" :disabled="!dragOptions" :animation="0"
      class="absolute inset-0" @start="onStart" @end="onEnd">
      <div v-for="row in rows" :key="String(row.key)" :ref="measure" :data-index="row.index" :data-key="row.key"
        class="absolute" :class="{ 'transition-[top,left] duration-300': reflowing }" :style="{
          top: `${row.start}px`,
          left: `${row.lane * (columnWidth + gap)}px`,
          width: `${columnWidth}px`,
        }">
        <slot :item="items[row.index]!" :dragging="draggingId === row.key"
          :target="!!draggingId && targetId === row.key && draggingId !== row.key" />
      </div>
    </VueDraggable>
  </div>
</template>
