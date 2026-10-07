<script setup lang="ts">
import ColorPicker from "@/components/ColorPicker.vue";
import type { KnotMeta } from "@/lib/FMK/crypto";
import { Icon } from "@iconify/vue/offline";

const meta = defineModel<KnotMeta>("meta", { required: true });

// Pinning or unpinning puts the knot on top of its new section. Pinning an archived knot takes it
// out of the archive (like Keep)
function togglePin() {
  const pinned = !meta.value.pinned;
  meta.value = {
    ...meta.value,
    pinned,
    order: Date.now(),
    archived: pinned ? false : meta.value.archived,
  };
}

function setColor(color: string | null) {
  meta.value = { ...meta.value, color };
}
</script>

<template>
  <div class="flex items-center gap-1">
    <button
      class="btn btn-ghost btn-sm btn-circle"
      :class="{ 'btn-active': meta.pinned }"
      :title="meta.pinned ? 'Unpin' : 'Pin'"
      @click="togglePin"
    >
      <Icon :icon="meta.pinned ? 'lucide:pin-off' : 'lucide:pin'" />
    </button>

    <div class="dropdown dropdown-end">
      <div tabindex="0" role="button" class="btn btn-ghost btn-sm btn-circle" title="Color">
        <Icon icon="lucide:palette" />
      </div>
      <ColorPicker :current="meta.color" @pick="setColor" />
    </div>
  </div>
</template>
