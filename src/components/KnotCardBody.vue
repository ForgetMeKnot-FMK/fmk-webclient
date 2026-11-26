<script setup lang="ts">
import { swatchOf, useTaxonomy } from "@/composables/useTaxonomy";
import KnotCover from "@/components/KnotCover.vue";
import { renderPreview } from "@/lib/markdownPreview";
import type { KnotAttributesData } from "@/lib/FMK/crypto";
import { Icon } from "@iconify/vue/offline";
import { computed } from "vue";
import { useRoute } from "vue-router";

const props = defineProps<{ card: KnotAttributesData }>();

/* On overflow, show "+N labels" */
const MAX_LABELS = 3;
const { labelsOf, categoryPath } = useTaxonomy();
const labels = computed(() => labelsOf(props.card.labels));
const category = computed(() => categoryPath(props.card.category).join(" / "));
const previewHtml = computed(() => renderPreview(props.card.preview));

const route = useRoute();
const archivedMark = computed(() => props.card.archived && route.query.archive !== "1");
</script>

<template>
  <KnotCover v-if="card.cover" :cover="card.cover" class="-mx-6 -mt-6 mb-1" />
  <p v-if="archivedMark" class="flex items-center gap-1 text-xs text-soft" data-archived>
    <Icon icon="lucide:archive" class="shrink-0" /> Archived
  </p>
  <p v-if="category" class="flex items-center gap-1 text-xs text-soft" data-category>
    <Icon icon="lucide:shopping-basket" class="shrink-0" />
    <span class="truncate">{{ category }}</span>
  </p>
  <h3 class="card-title text-base">{{ card.title || "Untitled" }}</h3>
  <div class="knot-preview text-sm text-soft line-clamp-10" v-html="previewHtml"></div>
  <p v-if="card.tags.length" class="my-1 text-xs text-soft break-words" data-tags>
    <span v-for="t in card.tags" :key="t" class="mr-2">#{{ t }}</span>
  </p>
  <div v-if="labels.length" class="flex flex-wrap gap-1" data-labels>
    <span v-for="l in labels.slice(0, MAX_LABELS)" :key="l.id" class="knot-chip">
      <span v-if="swatchOf(l.color)" class="size-2 rounded-full" :class="swatchOf(l.color)!"></span>
      {{ l.name }}
    </span>
    <span v-if="labels.length > MAX_LABELS" class="knot-chip"
      >+{{ labels.length - MAX_LABELS }}</span
    >
  </div>
</template>
