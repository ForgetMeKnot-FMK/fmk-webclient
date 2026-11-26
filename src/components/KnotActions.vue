<script setup lang="ts">
import ColorPicker from "@/components/ColorPicker.vue";
import KnotLoader from "@/components/KnotLoader.vue";
import type { KnotMeta } from "@/lib/FMK/crypto";
import { Icon } from "@iconify/vue/offline";
import { useMediaQuery } from "@vueuse/core";
import { onWatcherCleanup, ref, watch } from "vue";

const meta = defineModel<KnotMeta>("meta", { required: true });

function togglePin() {
  const pinned = !meta.value.pinned;
  meta.value = {
    ...meta.value,
    pinned,
    order: Date.now(),
    archived: pinned ? false : meta.value.archived,
  };
}

/* Knot pinning animation */
const TIE_MS = 800;
const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
const tied = ref(false);
watch(
  () => [meta.value.pinned, meta.value.order] as const,
  ([pinned, order]) => {
    const left = TIE_MS - (Date.now() - (order ?? 0));
    tied.value = pinned && !reduced.value && left > 0;
    if (!tied.value) return;
    const timer = setTimeout(() => (tied.value = false), left);
    onWatcherCleanup(() => clearTimeout(timer));
  },
  { immediate: true },
);

function setColor(color: string | null) {
  meta.value = { ...meta.value, color };
}
</script>

<template>
  <div class="flex items-center gap-1">
    <button class="btn btn-ghost btn-sm btn-circle" :class="{ 'btn-active': meta.pinned }"
      :title="meta.pinned ? 'Unpin' : 'Pin'" @click="togglePin">
      <KnotLoader v-if="tied" mode="still" :height="12" class="text-base-content" data-tied />
      <Icon v-else :icon="meta.pinned ? 'lucide:pin-off' : 'lucide:pin'" />
    </button>

    <div class="dropdown dropdown-end">
      <div tabindex="0" role="button" class="btn btn-ghost btn-sm btn-circle" title="Color">
        <Icon icon="lucide:palette" />
      </div>
      <ColorPicker :current="meta.color" @pick="setColor" />
    </div>
  </div>
</template>
