<script setup lang="ts">
import KnotLoader from "@/components/KnotLoader.vue";
import KnotCardBody from "@/components/KnotCardBody.vue";
import { cardColorClass } from "@/lib/FMK/colors";
import VirtualMasonry from "@/components/VirtualMasonry.vue";
import { useMasonryColumns } from "@/lib/masonry";
import { useKnotsStore, type KnotCardData } from "@/stores/knots";
import { useToastsStore } from "@/stores/toasts";
import { Icon } from "@iconify/vue/offline";
import { onMounted, ref, useTemplateRef } from "vue";

// Deleted knots (GET /knot/trash), newest deletion first, shown like the index's cards (no pin
// or color: they can't be opened or changed, only restored)
const knots = useKnotsStore();
const area = useTemplateRef<HTMLElement>("area");
const layout = useMasonryColumns(area);
const items = ref<KnotCardData[]>([]);
const loading = ref(true);
// Only when the trash couldn't load: a failed restore shows a toast
const error = ref("");
const toasts = useToastsStore();

onMounted(async () => {
  try {
    items.value = await knots.loadTrash();
  } catch {
    error.value = "Couldn't load the trash.";
  } finally {
    loading.value = false;
  }
});

async function restore(id: string) {
  try {
    await knots.restoreKnot(id);
    items.value = items.value.filter((k) => k.id !== id);
  } catch {
    toasts.error("Couldn't restore that knot.");
  }
}
</script>

<template>
  <div v-if="loading" class="flex justify-center">
    <KnotLoader class="text-base-content" />
  </div>
  <div v-if="error" role="alert" class="alert mb-4">{{ error }}</div>
  <p v-if="!loading && !items.length" class="text-soft">The trash is empty. Nothing has been cut loose.</p>
  <div ref="area">
    <div :style="layout.boardStyle">
      <VirtualMasonry
        :items="items"
        :columns="layout.columns"
        :gap="layout.gap"
        :card-width="layout.cardWidth"
      >
        <template #default="{ item: k }">
          <div
            class="card card-border"
            :class="cardColorClass(k.color, 'bg-base-200/40 border-base-content/40')"
            data-trash-item
          >
            <div class="card-body gap-2 p-6 pb-2">
              <KnotCardBody :card="k" />
            </div>
            <!-- Same tinted footer as the index's cards -->
            <div
              class="card-actions justify-end rounded-b-[inherit] bg-base-content/[0.025] px-2 py-1"
            >
              <button class="btn btn-ghost btn-sm" @click="restore(k.id)">
                <Icon icon="lucide:undo-2" /> Restore
              </button>
            </div>
          </div>
        </template>
      </VirtualMasonry>
    </div>
  </div>
</template>
