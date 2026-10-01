<script setup lang="ts">
import { KNOT_COLORS } from "@/lib/knotColors";
import { Icon } from "@iconify/vue";
import { useTemplateRef } from "vue";

defineProps<{ count: number; allPinned: boolean }>();
const emit = defineEmits<{
  clear: [];
  pin: [pinned: boolean];
  color: [color: string | null];
  delete: [];
}>();

const confirmDialog = useTemplateRef<HTMLDialogElement>("confirm");
</script>

<template>
  <div class="navbar bg-base-200 rounded-box min-h-0 h-full py-0 px-2 gap-2">
    <button class="btn btn-ghost btn-sm btn-circle" title="Clear selection" @click="emit('clear')">
      <Icon icon="lucide:x" />
    </button>
    <span class="flex-1 font-semibold">{{ count }} selected</span>

    <button
      class="btn btn-ghost btn-sm"
      :title="allPinned ? 'Unpin' : 'Pin'"
      @click="emit('pin', !allPinned)"
    >
      <Icon :icon="allPinned ? 'lucide:pin-off' : 'lucide:pin'" />
      <span class="hidden sm:inline">{{ allPinned ? "Unpin" : "Pin" }}</span>
    </button>

    <div class="dropdown dropdown-end">
      <div tabindex="0" role="button" class="btn btn-ghost btn-sm" title="Color">
        <Icon icon="lucide:palette" />
        <span class="hidden sm:inline">Color</span>
      </div>
      <div
        tabindex="0"
        class="dropdown-content bg-base-100 rounded-box z-10 p-2 shadow-md flex gap-1"
      >
        <button
          class="btn btn-sm btn-circle bg-base-100"
          title="Default"
          @click="emit('color', null)"
        >
          <Icon icon="lucide:droplet-off" />
        </button>
        <button
          v-for="c in KNOT_COLORS"
          :key="c.name"
          class="btn btn-sm btn-circle"
          :class="c.swatch"
          :title="c.name"
          @click="emit('color', c.name)"
        ></button>
      </div>
    </div>

    <button
      class="btn btn-ghost btn-sm text-error"
      title="Delete"
      @click="confirmDialog?.showModal()"
    >
      <Icon icon="lucide:trash-2" />
      <span class="hidden sm:inline">Delete</span>
    </button>

    <dialog ref="confirm" class="modal">
      <div class="modal-box">
        <h3 class="text-lg font-bold">Delete {{ count }} knot{{ count === 1 ? "" : "s" }}?</h3>
        <p class="py-4">This can't be undone.</p>
        <div class="modal-action">
          <form method="dialog" class="flex gap-2">
            <button class="btn">Cancel</button>
            <button class="btn btn-error" @click="emit('delete')">Delete</button>
          </form>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>
  </div>
</template>
