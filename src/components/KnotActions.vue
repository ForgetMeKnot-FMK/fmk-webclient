<script setup lang="ts">
import type { KnotMeta } from "@/lib/knotCrypto";
import { KNOT_COLORS } from "@/lib/knotColors";
import { Icon } from "@iconify/vue";

const meta = defineModel<KnotMeta>("meta", { required: true });

// Most recently pinned sorts first
function togglePin() {
  const pinned = !meta.value.pinned;
  meta.value = { ...meta.value, pinned, pinOrder: pinned ? Date.now() : null };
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
      <div tabindex="0" class="dropdown-content bg-base-100 rounded-box z-10 p-2 shadow-md flex gap-1">
        <button
          class="btn btn-sm btn-circle bg-base-100"
          :class="{ 'ring-2 ring-base-content': !meta.color }"
          title="Default"
          @click="setColor(null)"
        >
          <Icon icon="lucide:droplet-off" />
        </button>
        <button
          v-for="c in KNOT_COLORS"
          :key="c.name"
          class="btn btn-sm btn-circle"
          :class="[c.swatch, { 'ring-2 ring-base-content': meta.color === c.name }]"
          :title="c.name"
          @click="setColor(c.name)"
        ></button>
      </div>
    </div>
  </div>
</template>
