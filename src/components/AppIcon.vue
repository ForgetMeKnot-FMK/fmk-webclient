<script setup lang="ts">
import { appIconShape } from "@/lib/appIcon";

// The app's icon in the app bar: the favicon's knot (lib/appIcon.ts), in the theme's colors
// (the favicon itself is fixed black and white): the square is the text color, the rope the
// page's background, so it is monochrome in every theme and turns over in dark ones
const { viewBox, square, rope, path, overs } = appIconShape();
</script>

<template>
  <svg :viewBox="viewBox" aria-hidden="true" data-logo-icon>
    <rect
      :x="square.x"
      :y="square.y"
      :width="square.size"
      :height="square.size"
      :rx="square.radius"
      class="fill-base-content"
    />
    <g fill="none" stroke-linejoin="round">
      <polyline :points="path" class="stroke-base-100" :stroke-width="rope" stroke-linecap="round" />
      <polyline :points="path" class="stroke-base-content" :stroke-width="rope / 2" stroke-linecap="round" />
      <template v-for="(o, i) in overs" :key="i">
        <polyline :points="o.outline" class="stroke-base-100" :stroke-width="rope" stroke-linecap="butt" />
        <polyline :points="o.fill" class="stroke-base-content" :stroke-width="rope / 2" stroke-linecap="round" />
      </template>
    </g>
  </svg>
</template>
