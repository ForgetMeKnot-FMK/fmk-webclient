<script setup lang="ts">
import type { KnotCover } from "@/lib/FMK/crypto";
import { imageUrl } from "@/lib/knotImages";
import { ref, watch } from "vue";

// A knot's cover on its card (a thumbnail of its first image). Loaded when the card is
// rendered (the masonry renders only the cards near the view); its size is known up front, so
// the card keeps its height while it loads
const props = defineProps<{ cover: KnotCover }>();
const src = ref<string | undefined>();

watch(
  () => props.cover.id,
  (id) => {
    src.value = undefined;
    imageUrl(id)
      .then((url) => props.cover.id === id && (src.value = url))
      .catch(() => {}); // offline and not kept here: the empty box stays
  },
  { immediate: true },
);
</script>

<template>
  <figure class="overflow-hidden rounded-t-box" data-cover>
    <img
      :src="src"
      :width="cover.w"
      :height="cover.h"
      alt=""
      class="block h-auto w-full bg-base-200"
      draggable="false"
    />
  </figure>
</template>
