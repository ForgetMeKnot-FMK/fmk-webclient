<script setup lang="ts">

/* Rope width in px */
const ROPE_PX = 4;
</script>

<template>
  <svg class="block w-full" :height="ROPE_PX" aria-hidden="true" data-rope-line>
    <line x1="0" x2="100%" y1="50%" y2="50%" stroke="currentColor" :stroke-width="ROPE_PX" />
    <line x1="0" x2="100%" y1="50%" y2="50%" class="stroke-base-100" :stroke-width="ROPE_PX / 2" />
  </svg>
</template>
