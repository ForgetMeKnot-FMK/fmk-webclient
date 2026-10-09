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
  selecting?: boolean; // selection mode: clicks toggle instead of opening
  dropSlot?: boolean; // being dragged: shown as the empty slot where it will land
}>();
const emit = defineEmits<{ "update:meta": [meta: KnotMeta]; toggle: []; info: [] }>();

// Prefetch + decrypt after 150ms of hover/focus, skipping quick fly-overs
const knots = useKnotsStore();
const active = computed(() => knots.activeId === props.card.id);
const { start, stop } = useTimeoutFn(
  () => knots.prefetch(props.card.id).catch(() => {}), // a failed prefetch just means fetching on open
  150,
  { immediate: false },
);

// Hold to select, like Keep; moving on from there drags instead (see KnotIndexView)
const root = useTemplateRef<HTMLElement>("root");
const { justLongPressed } = useLongPress(root, () => emit("toggle"));

// Ctrl/Cmd+click, or any click while selecting, toggles selection instead of opening;
// the click that ends a long press does neither
function onClickCapture(e: MouseEvent) {
  const afterLongPress = justLongPressed();
  const toggle = e.ctrlKey || e.metaKey || props.selecting;
  if (!afterLongPress && !toggle) {
    knots.activeId = props.card.id; // opening: this card morphs into the editor
    return;
  }
  e.preventDefault(); // RouterLink ignores prevented clicks (also blocks Ctrl+click's new tab)
  e.stopPropagation();
  if (!afterLongPress) emit("toggle");
}

// Right click opens the card's ⋮ menu (a focus-based dropdown). Mouse only: on touch, holding
// selects. Skipped where the menu isn't shown (phones) or while selecting
function openMenu(e: MouseEvent) {
  const pointer = (e as Partial<PointerEvent>).pointerType; // missing in some browsers: a mouse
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
    <!-- (Uncolored cards get a faint tint and a clear border, so they don't blend into the page) -->
    <span
      v-if="selected"
      class="knot-badge badge badge-primary badge-sm absolute -top-2 -left-2 z-1"
    >
      <Icon icon="lucide:check" />
    </span>
    <!-- Condensed, like Keep: long previews, so cards differ in height (masonry) -->
    <RouterLink
      :to="`/editor/${card.id}`"
      class="card-body gap-2 p-6 sm:pb-2"
      draggable="false"
      data-knot-link
    >
      <KnotCardBody :card="card" />
    </RouterLink>
    <!-- Pin/color/more: on phones, none (select the card instead); with a mouse, shown on hover or focus.
         The footer itself stays, with a faint tint (on top of the card's color), so it reads as one -->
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
