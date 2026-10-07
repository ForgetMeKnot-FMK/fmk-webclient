<script setup lang="ts">
import CategoryPicker from "@/components/CategoryPicker.vue";
import LabelPicker from "@/components/LabelPicker.vue";
import TagEditor from "@/components/TagEditor.vue";
import { swatchOf, useTaxonomy } from "@/composables/useTaxonomy";
import { metaOf, type KnotMeta } from "@/lib/FMK/crypto";
import { blobIdsOf, knotImageUsage, maxImages, sizeText } from "@/lib/knotImages";
import { useKnotsStore, type KnotCardData, type OpenedKnot } from "@/stores/knots";
import { Icon } from "@iconify/vue/offline";
import { computed, ref, useTemplateRef, watch } from "vue";

// Details of one knot, and its labels, category and tags (each change is saved at once).
// A bottom sheet on phones, a centered dialog from `sm` up
const props = defineProps<{ card: KnotCardData | null }>();
const emit = defineEmits<{ "update:meta": [meta: KnotMeta]; close: [] }>();

const knots = useKnotsStore();
const { labelsOf, categoryPath } = useTaxonomy();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");

// The full knot (fetched like a hover prefetch), for its dates and size
const opened = ref<OpenedKnot | null>(null);
const editing = ref<"labels" | "category" | "tags" | null>(null);
// Its images against the per-knot quota
const images = ref<Awaited<ReturnType<typeof knotImageUsage>> | null>(null);

watch(
  () => props.card?.id,
  (id) => {
    opened.value = null;
    editing.value = null;
    if (!id) return dialog.value?.close();
    dialog.value?.showModal();
    images.value = null;
    knots
      .prefetch(id)
      .then(async (k) => {
        if (props.card?.id !== id) return;
        opened.value = k;
        const cover = props.card?.cover;
        const use = await knotImageUsage(blobIdsOf(k.markdown), cover ? [cover.id] : []);
        if (props.card?.id === id) images.value = use;
      })
      .catch(() => {});
  },
  { flush: "post" },
);

function set<K extends keyof KnotMeta>(key: K, value: KnotMeta[K]) {
  if (props.card) emit("update:meta", { ...metaOf(props.card), [key]: value });
}
const labels = computed({ get: () => props.card?.labels ?? [], set: (v) => set("labels", v) });
const category = computed({
  get: () => props.card?.category ?? null,
  set: (v) => {
    set("category", v);
    editing.value = null;
  },
});
const tags = computed({ get: () => props.card?.tags ?? [], set: (v) => set("tags", v) });

const toggleEditing = (what: "labels" | "category" | "tags") =>
  (editing.value = editing.value === what ? null : what);

// "…" while the knot loads
const date = (iso: string | undefined) => {
  if (!opened.value) return "…";
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Unknown";
};
const size = computed(() => {
  const md = opened.value?.markdown;
  if (md === undefined) return "…";
  const words = md.split(/\s+/).filter(Boolean).length;
  return `${words} word${words === 1 ? "" : "s"}, ${md.length} character${md.length === 1 ? "" : "s"}`;
});
</script>

<template>
  <dialog ref="dialog" class="modal modal-bottom sm:modal-middle" data-knot-info @close="emit('close')">
    <div v-if="card" class="modal-box flex flex-col gap-5">
      <div class="flex items-start gap-2">
        <h3 class="flex-1 text-lg font-bold break-words">{{ card.title || "Untitled" }}</h3>
        <form method="dialog">
          <button class="btn btn-ghost btn-sm btn-circle" title="Close"><Icon icon="lucide:x" /></button>
        </form>
      </div>

      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt class="text-base-content/60">Created</dt>
        <dd>{{ date(opened?.initial.doc.created_at) }}</dd>
        <dt class="text-base-content/60">Edited</dt>
        <dd>{{ date(opened?.initial.doc.updated_at) }}</dd>
        <dt class="text-base-content/60">Size</dt>
        <dd>{{ size }}</dd>
        <dt class="text-base-content/60">Images</dt>
        <dd data-images>
          <template v-if="images">
            {{ images.count }} of {{ maxImages(images.quota) }},
            {{ sizeText(images.bytes) }} of {{ sizeText(images.quota.knot_bytes) }}
          </template>
          <template v-else>…</template>
        </dd>
        <dt class="text-base-content/60">Pinned</dt>
        <dd>{{ card.pinned ? "Yes" : "No" }}</dd>
      </dl>

      <section class="flex flex-col gap-2" data-section="labels">
        <div class="flex items-center justify-between">
          <h4 class="text-sm font-semibold">Labels</h4>
          <button class="btn btn-ghost btn-sm text-primary" @click="toggleEditing('labels')">
            {{ editing === "labels" ? "Done" : "Edit" }}
          </button>
        </div>
        <div v-if="labelsOf(card.labels).length" class="flex flex-wrap gap-1">
          <span v-for="l in labelsOf(card.labels)" :key="l.id" class="knot-chip">
            <span v-if="swatchOf(l.color)" class="size-2 rounded-full" :class="swatchOf(l.color)!"></span>
            {{ l.name }}
            <button
              class="btn btn-ghost btn-xs btn-circle -mr-1 size-4 min-h-0"
              :title="`Remove ${l.name}`"
              @click="labels = labels.filter((id) => id !== l.id)"
            >
              <Icon icon="lucide:x" class="size-3" />
            </button>
          </span>
        </div>
        <p v-else-if="editing !== 'labels'" class="text-sm text-base-content/50">No labels</p>
        <LabelPicker v-if="editing === 'labels'" v-model="labels" />
      </section>

      <section class="flex flex-col gap-2" data-section="category">
        <div class="flex items-center justify-between">
          <h4 class="text-sm font-semibold">Category</h4>
          <button class="btn btn-ghost btn-sm text-primary" @click="toggleEditing('category')">
            {{ editing === "category" ? "Done" : "Change" }}
          </button>
        </div>
        <p v-if="categoryPath(card.category).length" class="flex items-center gap-1 text-sm">
          <Icon icon="lucide:folder" class="opacity-50" />
          {{ categoryPath(card.category).join(" / ") }}
        </p>
        <p v-else-if="editing !== 'category'" class="text-sm text-base-content/50">No category</p>
        <CategoryPicker v-if="editing === 'category'" v-model="category" />
      </section>

      <section class="flex flex-col gap-2" data-section="tags">
        <div class="flex items-center justify-between">
          <h4 class="text-sm font-semibold">Tags</h4>
          <button class="btn btn-ghost btn-sm text-primary" @click="toggleEditing('tags')">
            {{ editing === "tags" ? "Done" : "Edit" }}
          </button>
        </div>
        <p v-if="!tags.length && editing !== 'tags'" class="text-sm text-base-content/50">No tags</p>
        <TagEditor v-else v-model="tags" :show-input="editing === 'tags'" />
      </section>
    </div>
    <form method="dialog" class="modal-backdrop"><button>close</button></form>
  </dialog>
</template>
