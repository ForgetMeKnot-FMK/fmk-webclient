<script setup lang="ts">
import { useSearchStore } from "@/stores/search";
import { computed, type CSSProperties } from "vue";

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
  <div v-show="store.searching" class="absolute inset-0 z-10 bg-base-100" :aria-busy="store.searching"
    data-search-loading>
    <div :style="style">
      <div v-for="(h, i) in [...HEIGHTS, ...HEIGHTS]" :key="i" class="skeleton rounded-box" :class="h"></div>
    </div>
  </div>
</template>
