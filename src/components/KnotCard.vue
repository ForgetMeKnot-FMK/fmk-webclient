<script setup lang="ts">
import KnotActions from "@/components/KnotActions.vue";
import { cardColorClass } from "@/lib/FMK/colors";
import type { KnotAttributesData, KnotMeta } from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { Icon } from "@iconify/vue";
import { onLongPress, useTimeoutFn } from "@vueuse/core";
import { useTemplateRef } from "vue";

const props = defineProps<{
  card: KnotAttributesData & { id: string };
  draggable?: boolean;
  selected?: boolean;
  selecting?: boolean; // selection mode: clicks toggle instead of opening
}>();
const emit = defineEmits<{ "update:meta": [meta: KnotMeta]; toggle: [] }>();

// Prefetch + decrypt after 150ms of hover/focus, skipping quick fly-overs
const knots = useKnotsStore();
const { start, stop } = useTimeoutFn(
  () => knots.prefetch(props.card.id).catch(() => {}), // a failed prefetch just means fetching on open
  150,
  { immediate: false },
);

// Hold to select (touch and mouse); the click that follows the release is ignored
const root = useTemplateRef<HTMLElement>("root");
let ignoreNextClick = false;
onLongPress(root, () => emit("toggle"), {
  delay: 450,
  onMouseUp: (_duration, _distance, isLongPress) => (ignoreNextClick = isLongPress),
});

// Ctrl/Cmd+click, or any click while selecting, toggles selection instead of opening
function onClickCapture(e: MouseEvent) {
  const toggle = e.ctrlKey || e.metaKey || props.selecting;
  if (!ignoreNextClick && !toggle) return;
  e.preventDefault(); // RouterLink ignores prevented clicks (also blocks Ctrl+click's new tab)
  e.stopPropagation();
  if (!ignoreNextClick) emit("toggle");
  ignoreNextClick = false;
}
</script>

<template>
  <div
    ref="root"
    class="knot-vt card card-border hover:shadow-md transition-shadow select-none [-webkit-touch-callout:none]"
    :class="[
      cardColorClass(card.color),
      { 'cursor-grab': draggable && !selecting, 'ring-2 ring-primary': selected },
    ]"
    :title="draggable && !selecting ? 'Drag to reorder' : undefined"
    :style="{ viewTransitionName: `knot-${card.id}` }"
    @mouseenter="start()"
    @mouseleave="stop()"
    @focusin="start()"
    @focusout="stop()"
    @click.capture="onClickCapture"
  >
    <span v-if="selected" class="badge badge-primary badge-sm absolute -top-2 -left-2 z-1">
      <Icon icon="lucide:check" />
    </span>
    <RouterLink :to="`/editor/${card.id}`" class="card-body pb-2" draggable="false">
      <h3 class="card-title">{{ card.title || "Untitled" }}</h3>
      <p class="text-sm text-base-content/70 whitespace-pre-line line-clamp-6">{{ card.preview }}</p>
    </RouterLink>
    <div class="card-actions justify-end px-4 pb-3" :class="{ invisible: selecting }">
      <KnotActions :meta="card" @update:meta="emit('update:meta', $event)" />
    </div>
  </div>
</template>
