<script setup lang="ts">
// A straight stretch of rope, as a horizontal rule: the loader's thread without a knot
// (KnotLoader), so it reads as the same rope. Its outline is the text color around it
// (currentColor), its middle the page background (base-100). See docs/plans/knot-motifs.md
const ROPE_PX = 4; // the loader's rope at its usual size (24 px tall)
</script>

<template>
  <svg class="block w-full" :height="ROPE_PX" aria-hidden="true" data-rope-line>
    <line x1="0" x2="100%" y1="50%" y2="50%" stroke="currentColor" :stroke-width="ROPE_PX" />
    <line x1="0" x2="100%" y1="50%" y2="50%" class="stroke-base-100" :stroke-width="ROPE_PX / 2" />
  </svg>
</template>
