<script setup lang="ts">
import KnotActions from "@/components/KnotActions.vue";
import KnotCardBody from "@/components/KnotCardBody.vue";
import KnotMenu from "@/components/KnotMenu.vue";
import { useLongPress } from "@/composables/useLongPress";
import { cardColorClass } from "@/lib/FMK/colors";
import type { KnotAttributesData, KnotMeta } from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { Icon } from "@iconify/vue/offline";
import { useTimeoutFn } from "@vueuse/core";
import { computed, useTemplateRef } from "vue";

const props = defineProps<{
  card: KnotAttributesData & { id: string };
  draggable?: boolean;
  selected?: boolean;

  /* Whether we are in selection mode */
  selecting?: boolean;

  dropSlot?: boolean;
}>();
const emit = defineEmits<{ "update:meta": [meta: KnotMeta]; toggle: []; info: [] }>();

const PREFETCH_DURATION_MS = 150;

/* Prefetch knots (+ decrypt) after `PREFETCH_DURATION_MS` of hover/focus */
const knots = useKnotsStore();
const active = computed(() => knots.activeId === props.card.id);
const { start, stop } = useTimeoutFn(
  () =>
    knots.prefetch(props.card.id).catch(() => {
      /* prefetch failure, will need to fetch on open */
    }),
  PREFETCH_DURATION_MS,
  { immediate: false },
);

const root = useTemplateRef<HTMLElement>("root");
const { justLongPressed } = useLongPress(root, () => emit("toggle"));

/* Multi-select */
function onClickCapture(e: MouseEvent) {
  const afterLongPress = justLongPressed();
  const toggle = e.ctrlKey || e.metaKey || props.selecting;
  if (!afterLongPress && !toggle) {
    /* ID of the card to morph into the editor */
    knots.activeId = props.card.id;
    return;
  }
  /* Note: RouterLink ignores prevented clicks (also blocks Ctrl+click's new tab) */
  e.preventDefault();
  e.stopPropagation();
  if (!afterLongPress) emit("toggle");
}

/* Right click menu (overrides browser ctx menu) */
function openMenu(e: MouseEvent) {
  const pointer = (e as Partial<PointerEvent>).pointerType;
  if (pointer && pointer !== "mouse") return;
  const more = root.value?.querySelector<HTMLElement>("[title=More]");
  if (!more?.offsetParent || props.selecting) return;
  e.preventDefault();
  more.focus();
}
</script>

<template>
  <div
    ref="root"
    class="group knot-vt card card-border hover:shadow-md transition-shadow select-none [-webkit-touch-callout:none]"
    :class="[
      cardColorClass(card.color, 'bg-base-200/40 border-base-content/40'),
      {
        'cursor-grab': draggable && !selecting,
        'ring-2 ring-primary': selected,
        'knot-drop-slot': dropSlot,
      },
    ]"
    :title="draggable && !selecting ? 'Drag to reorder' : undefined"
    :style="{ '--knot-vt': active ? `knot-${card.id}` : undefined }"
    @mouseenter="start()"
    @mouseleave="stop()"
    @focusin="start()"
    @focusout="stop()"
    @click.capture="onClickCapture"
    @contextmenu="openMenu"
  >
    <span
      v-if="selected"
      class="knot-badge badge badge-primary badge-sm absolute -top-2 -left-2 z-1"
    >
      <Icon icon="lucide:check" />
    </span>
    <RouterLink
      :to="`/editor/${card.id}`"
      class="card-body gap-2 p-6 sm:pb-2"
      draggable="false"
      data-knot-link
    >
      <KnotCardBody :card="card" />
    </RouterLink>
    <div class="max-sm:hidden rounded-b-[inherit] bg-base-content/[0.025]">
      <div
        class="card-actions justify-end px-2 py-1 transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100"
        :class="{ invisible: selecting }"
      >
        <KnotActions :meta="card" @update:meta="emit('update:meta', $event)" />
        <KnotMenu :meta="card" @update:meta="emit('update:meta', $event)" @info="emit('info')" />
      </div>
    </div>
  </div>
</template>
