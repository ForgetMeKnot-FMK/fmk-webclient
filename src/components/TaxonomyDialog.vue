<script setup lang="ts">
import ColorPicker from "@/components/ColorPicker.vue";
import { swatchOf, TaxonomyError, useTaxonomy } from "@/composables/useTaxonomy";
import { useToastsStore } from "@/stores/toasts";
import { Icon } from "@iconify/vue/offline";
import { ref, useTemplateRef, watch } from "vue";

// Edit the labels or the categories (opened from the sidebar): rename, recolor (labels), move
// (categories) and delete. Each change is saved at once. Deleting asks first, on the same button
const props = defineProps<{ kind: "labels" | "categories" | null }>();
const emit = defineEmits<{ close: [] }>();

const t = useTaxonomy();
const toasts = useToastsStore();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
// The row whose Delete was pressed once (the next press deletes)
const confirming = ref<string | null>(null);

watch(
  () => props.kind,
  (kind) => {
    confirming.value = null;
    if (kind) dialog.value?.showModal();
    else dialog.value?.close();
  },
  { flush: "post" },
);

/**
 * Runs one change, and says why when it can't be made. A field shows its
 * saved value again after a failure.
 *
 * @param {() => Promise<void>} change The change
 * @param {HTMLInputElement | HTMLSelectElement} [field] The field it came from
 * @param {string} [saved] The field's saved value
 * @returns {Promise<void>} Resolves when done
 */
async function run(change: () => Promise<void>, field?: { value: string }, saved?: string) {
  try {
    await change();
  } catch (e) {
    if (field && saved !== undefined) field.value = saved;
    toasts.error(e instanceof TaxonomyError ? e.message : "Couldn't save that change. It slipped loose.");
  }
}

const target = (e: Event) => e.target as HTMLInputElement;

function remove(id: string) {
  if (confirming.value !== id) return (confirming.value = id);
  confirming.value = null;
  void run(() => (props.kind === "labels" ? t.deleteLabel(id) : t.deleteCategory(id)));
}

// Where a category can go: the top, or any category not under it
const parents = (id: string) => {
  const under = t.withSubcategories(id);
  return t.categories.value.filter((c) => !under.includes(c.id));
};
</script>

<template>
  <dialog ref="dialog" class="modal modal-bottom sm:modal-middle" data-taxonomy-dialog @close="emit('close')">
    <div class="modal-box flex flex-col gap-4">
      <div class="flex items-center gap-2">
        <h3 class="flex-1 text-lg font-bold">
          {{ kind === "labels" ? "Edit ribbons" : "Edit baskets" }}
        </h3>
        <form method="dialog">
          <button class="btn btn-ghost btn-sm btn-circle" title="Close"><Icon icon="lucide:x" /></button>
        </form>
      </div>

      <template v-if="kind === 'labels'">
        <p v-if="!t.labels.value.length" class="text-sm text-soft">No ribbons yet.</p>
        <ul class="flex flex-col gap-2">
          <li v-for="l in t.labels.value" :key="l.id" class="flex items-center gap-2" data-row>
            <div class="dropdown">
              <div tabindex="0" role="button" class="btn btn-ghost btn-sm btn-square" title="Color">
                <span
                  class="size-3 rounded-full"
                  :class="swatchOf(l.color) ?? 'border border-base-content/40'"
                ></span>
              </div>
              <ColorPicker :current="l.color" @pick="(c) => run(() => t.recolorLabel(l.id, c))" />
            </div>
            <input
              class="input input-sm flex-1"
              :value="l.name"
              aria-label="Name"
              @keydown.enter="target($event).blur()"
              @change="(e) => run(() => t.renameLabel(l.id, target(e).value), target(e), l.name)"
            />
            <button
              class="btn btn-sm"
              :class="confirming === l.id ? 'btn-error' : 'btn-ghost btn-square hover:bg-error hover:text-error-content'"
              :title="confirming === l.id ? 'Delete it' : 'Delete'"
              @click="remove(l.id)"
            >
              <span v-if="confirming === l.id">Delete?</span>
              <Icon v-else icon="lucide:trash-2" />
            </button>
          </li>
        </ul>
        <p class="text-xs text-soft">Deleting a ribbon takes it off its knots.</p>
      </template>

      <template v-else-if="kind === 'categories'">
        <p v-if="!t.categories.value.length" class="text-sm text-soft">
          No baskets yet.
        </p>
        <ul class="flex flex-col gap-2">
          <li
            v-for="c in t.categories.value"
            :key="c.id"
            class="flex flex-wrap items-center gap-2"
            :style="{ paddingLeft: `${c.depth}rem` }"
            data-row
          >
            <Icon icon="lucide:shopping-basket" class="shrink-0 opacity-50" />
            <input
              class="input input-sm min-w-0 flex-1"
              :value="c.name"
              aria-label="Name"
              @keydown.enter="target($event).blur()"
              @change="(e) => run(() => t.renameCategory(c.id, target(e).value), target(e), c.name)"
            />
            <select
              class="select select-sm w-36"
              aria-label="Inside"
              :value="c.parentId ?? ''"
              @change="
                (e) =>
                  run(
                    () => t.moveCategory(c.id, target(e).value || null),
                    target(e),
                    c.parentId ?? '',
                  )
              "
            >
              <option value="">Top level</option>
              <option v-for="p in parents(c.id)" :key="p.id" :value="p.id">
                {{ p.path.join(" / ") }}
              </option>
            </select>
            <button
              class="btn btn-sm"
              :class="confirming === c.id ? 'btn-error' : 'btn-ghost btn-square hover:bg-error hover:text-error-content'"
              :title="confirming === c.id ? 'Delete it' : 'Delete'"
              @click="remove(c.id)"
            >
              <span v-if="confirming === c.id">Delete?</span>
              <Icon v-else icon="lucide:trash-2" />
            </button>
          </li>
        </ul>
        <p class="text-xs text-soft">
          Deleting a basket leaves its knots without one. The baskets inside it move up.
        </p>
      </template>
    </div>
    <form method="dialog" class="modal-backdrop"><button>close</button></form>
  </dialog>
</template>
