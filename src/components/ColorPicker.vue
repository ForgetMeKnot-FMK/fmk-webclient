<script setup lang="ts">
import { KNOT_COLORS } from "@/lib/FMK/colors";
import { Icon } from "@iconify/vue/offline";

// Color swatches, as a dropdown's content: a compact grid on phones, a row from `sm` up
// (w-max: the dropdown is only as wide as its trigger, which would collapse the grid).
// The layout sits on an inner element: a display class on the dropdown-content itself would
// override DaisyUI's display:none, leaving the closed menu invisible but still clickable.
// `current` gets a ring; leave it out when there's no single current color (e.g. a bulk selection).
defineProps<{ current?: string | null }>();
const emit = defineEmits<{ pick: [color: string | null] }>();
</script>

<template>
  <div tabindex="0" class="dropdown-content w-max bg-base-100 rounded-box z-10 p-2 shadow-md">
    <div class="grid grid-cols-4 gap-1 sm:flex">
      <button
        class="btn btn-sm btn-circle bg-base-100"
        :class="{ 'ring-2 ring-base-content': current === null }"
        title="Default"
        @click="emit('pick', null)"
      >
        <Icon icon="lucide:droplet-off" />
      </button>
      <button
        v-for="c in KNOT_COLORS"
        :key="c.name"
        class="btn btn-sm btn-circle"
        :class="[c.swatch, { 'ring-2 ring-base-content': current === c.name }]"
        :title="c.name"
        @click="emit('pick', c.name)"
      ></button>
    </div>
  </div>
</template>
