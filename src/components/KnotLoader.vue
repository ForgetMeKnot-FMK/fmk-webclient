<script setup lang="ts">
import {
  frameAt,
  ROPE_WIDTH,
  TIGHT_PHASE,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  type KnotFrame,
} from "@/lib/knotAnimation";
import { useMediaQuery, useRafFn } from "@vueuse/core";
import { computed, ref } from "vue";

// A loading animation: knots tied one after another along a thread (lib/knotAnimation.ts).
// One colour, from the theme: the rope's outline is the text colour around it (currentColor),
// its middle the page background (base-100). Reduced motion shows a still knot
const { height = 24 } = defineProps<{ height?: number }>();

const CYCLE_MS = 4000;
const FRAMES = 120; // 30 per second
// Each frame is worked out the first time it shows, then kept (cheap on weak devices)
const cache = new Map<number, KnotFrame>();
const frame = (i: number) => {
  let f = cache.get(i);
  if (!f) cache.set(i, (f = frameAt(i / FRAMES)));
  return f;
};

const still = useMediaQuery("(prefers-reduced-motion: reduce)");
const index = ref(0);
let start = 0;
useRafFn(({ timestamp }) => {
  start ||= timestamp;
  index.value = Math.floor((((timestamp - start) % CYCLE_MS) / CYCLE_MS) * FRAMES);
});
const current = computed(() => frame(still.value ? Math.round(TIGHT_PHASE * FRAMES) : index.value));
const width = computed(() => (height * VIEW_WIDTH) / VIEW_HEIGHT);
</script>

<template>
  <svg
    :width="width"
    :height="height"
    :viewBox="`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`"
    fill="none"
    stroke-linejoin="round"
    aria-hidden="true"
    data-knot-loader
  >
    <polyline
      :points="current.path"
      stroke="currentColor"
      :stroke-width="ROPE_WIDTH"
      stroke-linecap="round"
    />
    <polyline
      :points="current.path"
      class="stroke-base-100"
      :stroke-width="ROPE_WIDTH / 2"
      stroke-linecap="round"
    />
    <template v-for="(o, i) in current.overs" :key="i">
      <polyline
        :points="o.outline"
        stroke="currentColor"
        :stroke-width="ROPE_WIDTH"
        stroke-linecap="butt"
      />
      <polyline
        :points="o.fill"
        class="stroke-base-100"
        :stroke-width="ROPE_WIDTH / 2"
        stroke-linecap="round"
      />
    </template>
  </svg>
</template>
