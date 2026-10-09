<script setup lang="ts">
import CategoryTree from "@/components/CategoryTree.vue";
import TaxonomyDialog from "@/components/TaxonomyDialog.vue";
import { useTaxonomy } from "@/composables/useTaxonomy";
import { Icon } from "@iconify/vue/offline";
import { ref } from "vue";
import { useRoute, type LocationQueryRaw } from "vue-router";

// The index's sidebar: the `drawer-side` of a DaisyUI drawer whose toggle has the id `drawer`
// (see KnotIndexView). Collapsed to icons on large screens, an overlay on smaller ones.
// Collapsed, the entries are larger squares. Each entry sets the index's filter in the URL
// query; the category tree folds per branch
defineProps<{ drawer: string }>();

const { labels, categories, allTags } = useTaxonomy();
// Which list the edit dialog shows (null: closed)
const editing = ref<"labels" | "categories" | null>(null);
const route = useRoute();

// Exactly this query is shown (no query: all knots). Marked with aria-current, which the menu
// highlights: RouterLink's own one ignores the query, so it would mark every entry
const isActive = (query: LocationQueryRaw) => {
  const keys = Object.keys(route.query);
  return keys.length === Object.keys(query).length && keys.every((k) => route.query[k] === query[k]);
};

const views = [
  { label: "All knots", icon: "lucide:layout-grid", query: {} },
  { label: "Unsorted", icon: "lucide:line-squiggle", query: { category: "none" } },
];
// Shown as one icon each while collapsed (clicking it expands the sidebar)
const sections = [
  { label: "Baskets", icon: "lucide:shopping-basket" },
  { label: "Ribbons", icon: "lucide:ribbon" },
  { label: "Stitches", icon: "lucide:hash" },
];
</script>

<template>
  <div class="drawer-side z-40 lg:h-full is-drawer-close:overflow-visible">
    <label :for="drawer" aria-label="Close sidebar" class="drawer-overlay"></label>
    <nav class="flex min-h-full flex-col bg-base-200 is-drawer-close:w-16 is-drawer-open:w-64" aria-label="Filters">
      <!-- The toggle stays at the top while the sidebar scrolls (sticky within the whole nav) -->
      <ul class="menu w-full sticky top-0 z-10 bg-base-200">
        <li>
          <label
            :for="drawer"
            class="is-drawer-close:tooltip is-drawer-close:tooltip-right is-drawer-close:size-12 is-drawer-close:grid is-drawer-close:place-content-center"
            data-tip="Expand"
            title="Toggle sidebar"
          >
            <Icon icon="lucide:panel-left-open" class="is-drawer-open:hidden size-5" />
            <Icon icon="lucide:panel-left-close" class="is-drawer-close:hidden" />
            <!-- Says what it does: the overlay (below lg) closes, the sidebar (lg) collapses to icons -->
            <span class="is-drawer-close:hidden lg:hidden">Close</span>
            <span class="is-drawer-close:hidden max-lg:hidden">Collapse</span>
          </label>
        </li>
      </ul>
      <ul class="menu w-full pt-0">
        <li v-for="v in views" :key="v.label">
          <RouterLink
            :to="{ query: v.query }"
            class="is-drawer-close:tooltip is-drawer-close:tooltip-right is-drawer-close:size-12 is-drawer-close:grid is-drawer-close:place-content-center"
            :aria-current="isActive(v.query) ? 'page' : false"
            :data-tip="v.label"
          >
            <Icon :icon="v.icon" class="is-drawer-close:size-5" />
            <span class="is-drawer-close:hidden">{{ v.label }}</span>
          </RouterLink>
        </li>
        <li v-for="s in sections" :key="s.label" class="is-drawer-open:hidden">
          <label :for="drawer" class="tooltip tooltip-right size-12 grid place-content-center" :data-tip="s.label">
            <Icon :icon="s.icon" class="size-5" />
          </label>
        </li>
      </ul>

      <ul class="menu w-full is-drawer-close:hidden">
        <li class="menu-title text-soft flex-row items-center justify-between">
          Baskets
          <button
            v-if="categories.length"
            class="btn btn-ghost btn-xs btn-square"
            title="Edit baskets"
            @click="editing = 'categories'"
          >
            <Icon icon="lucide:pencil" />
          </button>
        </li>
        <CategoryTree :parent-id="null" />
      </ul>

      <ul v-if="labels.length" class="menu w-full is-drawer-close:hidden">
        <li class="menu-title text-soft flex-row items-center justify-between">
          Ribbons
          <button class="btn btn-ghost btn-xs btn-square" title="Edit ribbons" @click="editing = 'labels'">
            <Icon icon="lucide:pencil" />
          </button>
        </li>
        <li v-for="l in labels" :key="l.id">
          <RouterLink :to="{ query: { label: l.id } }" :aria-current="isActive({ label: l.id }) ? 'page' : false">
            <Icon icon="lucide:ribbon" />
            <span class="truncate">{{ l.name }}</span>
          </RouterLink>
        </li>
      </ul>

      <ul v-if="allTags.length" class="menu w-full is-drawer-close:hidden">
        <li class="menu-title text-soft">Stitches</li>
        <li v-for="t in allTags" :key="t">
          <RouterLink :to="{ query: { tag: t } }" :aria-current="isActive({ tag: t }) ? 'page' : false">
            <Icon icon="lucide:hash" />
            <span class="truncate">{{ t }}</span>
          </RouterLink>
        </li>
      </ul>

      <ul class="menu w-full mt-auto">
        <li>
          <RouterLink
            :to="{ query: { archive: '1' } }"
            class="is-drawer-close:tooltip is-drawer-close:tooltip-right is-drawer-close:size-12 is-drawer-close:grid is-drawer-close:place-content-center"
            :aria-current="isActive({ archive: '1' }) ? 'page' : false"
            data-tip="Archive"
          >
            <Icon icon="lucide:archive" class="is-drawer-close:size-5" />
            <span class="is-drawer-close:hidden">Archive</span>
          </RouterLink>
        </li>
        <li>
          <RouterLink
            :to="{ query: { trash: '1' } }"
            class="is-drawer-close:tooltip is-drawer-close:tooltip-right is-drawer-close:size-12 is-drawer-close:grid is-drawer-close:place-content-center"
            :aria-current="isActive({ trash: '1' }) ? 'page' : false"
            data-tip="Trash"
          >
            <Icon icon="lucide:trash-2" class="is-drawer-close:size-5" />
            <span class="is-drawer-close:hidden">Trash</span>
          </RouterLink>
        </li>
      </ul>
    </nav>
    <TaxonomyDialog :kind="editing" @close="editing = null" />
  </div>
</template>
