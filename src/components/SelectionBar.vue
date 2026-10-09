<script setup lang="ts">
import ColorPicker from "@/components/ColorPicker.vue";
import { Icon } from "@iconify/vue/offline";
import { useTemplateRef } from "vue";

defineProps<{ count: number; allPinned: boolean; allArchived: boolean }>();
const emit = defineEmits<{
  clear: [];
  pin: [pinned: boolean];
  color: [color: string | null];
  archive: [archived: boolean];
  delete: [];
  organize: [];
}>();

const confirmDialog = useTemplateRef<HTMLDialogElement>("confirm");
</script>

<template>
  <div class="navbar bg-base-200 rounded-box min-h-0 h-full py-0 px-2 gap-2">
    <button class="btn btn-ghost btn-sm btn-circle text-soft" title="Clear selection" @click="emit('clear')">
      <Icon icon="lucide:x" />
    </button>
    <span class="flex-1 font-semibold text-soft">{{ count }} selected</span>

    <!-- One knot: its labels, category, tags and details (the Info dialog) -->
    <button
      v-if="count === 1"
      class="btn btn-ghost btn-sm text-soft"
      title="Ribbons & details"
      @click="emit('organize')"
    >
      <Icon icon="lucide:ribbon" />
      <span class="hidden sm:inline">Ribbons</span>
    </button>

    <button
      class="btn btn-ghost btn-sm text-soft"
      :title="allPinned ? 'Unpin' : 'Pin'"
      @click="emit('pin', !allPinned)"
    >
      <Icon :icon="allPinned ? 'lucide:pin-off' : 'lucide:pin'" />
      <span class="hidden sm:inline">{{ allPinned ? "Unpin" : "Pin" }}</span>
    </button>

    <div class="dropdown dropdown-end">
      <div tabindex="0" role="button" class="btn btn-ghost btn-sm text-soft" title="Color">
        <Icon icon="lucide:palette" />
        <span class="hidden sm:inline">Color</span>
      </div>
      <ColorPicker @pick="emit('color', $event)" />
    </div>

    <button
      class="btn btn-ghost btn-sm text-soft"
      :title="allArchived ? 'Unarchive' : 'Archive'"
      @click="emit('archive', !allArchived)"
    >
      <Icon :icon="allArchived ? 'lucide:archive-restore' : 'lucide:archive'" />
      <span class="hidden sm:inline">{{ allArchived ? "Unarchive" : "Archive" }}</span>
    </button>

    <button
      class="btn btn-ghost btn-sm text-soft hover:bg-error hover:text-error-content"
      title="Delete"
      @click="confirmDialog?.showModal()"
    >
      <Icon icon="lucide:trash-2" />
      <span class="hidden sm:inline">Delete</span>
    </button>

    <dialog ref="confirm" class="modal">
      <div class="modal-box">
        <h3 class="text-lg font-bold">Cut {{ count === 1 ? "this knot" : `${count} knots` }} loose?</h3>
        <p class="py-4">
          {{
            count === 1
              ? "It goes to the Trash. You can tie it back from there."
              : "They go to the Trash. You can tie them back from there."
          }}
        </p>
        <div class="modal-action">
          <form method="dialog" class="flex gap-2">
            <button class="btn">Cancel</button>
            <button class="btn btn-error" @click="emit('delete')">Cut loose</button>
          </form>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>
  </div>
</template>
