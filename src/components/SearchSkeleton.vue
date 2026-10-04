<script setup lang="ts">
import { useSearchStore } from "@/stores/search";
import { computed, type CSSProperties } from "vue";

// Placeholder cards over the index's grid while a search is pending: an opaque layer over the
// whole grid, so the grid itself doesn't change. Kept cheap on purpose (big indexes):
// - it reads the search store itself, so the index page doesn't re-render;
// - it is always there and only shown or hidden: adding an element makes the browser restyle
//   the whole page (DaisyUI's page-wide :has() rules);
// - same columns as the grid but plain rows: masonry measuring would force a layout.
const props = defineProps<{ gridStyle: CSSProperties }>();
const store = useSearchStore();
const style = computed(() => ({
  display: "grid",
  gridTemplateColumns: props.gridStyle.gridTemplateColumns,
  gap: props.gridStyle.columnGap,
  alignItems: "start",
}));
const HEIGHTS = ["h-32", "h-48", "h-40", "h-56"];
</script>

<template>
  <div
    v-show="store.searching"
    class="absolute inset-0 z-10 bg-base-100"
    :aria-busy="store.searching"
    data-search-loading
  >
    <div :style="style">
      <div
        v-for="(h, i) in [...HEIGHTS, ...HEIGHTS]"
        :key="i"
        class="skeleton rounded-box"
        :class="h"
      ></div>
    </div>
  </div>
</template>
