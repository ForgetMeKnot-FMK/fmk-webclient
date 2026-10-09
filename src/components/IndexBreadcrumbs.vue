<script setup lang="ts">
import { useTaxonomy } from "@/composables/useTaxonomy";
import { Icon } from "@iconify/vue/offline";
import { computed } from "vue";
import { useRoute, type LocationQueryRaw } from "vue-router";

// Where the index is (its filter, from the URL query), as DaisyUI breadcrumbs:
// All knots › Life › Food, All knots › Labels › Work, All knots › Trash, ...
// A crumb with `query` links there; the last one is the current place
type Crumb = { label: string; icon?: string; query?: LocationQueryRaw };

const route = useRoute();
const { categories, labels } = useTaxonomy();

const crumbs = computed((): Crumb[] => {
  const all: Crumb = { label: "All knots", icon: "lucide:layout-grid", query: {} };
  const { category, label, tag, trash, archive } = route.query;
  if (trash === "1") return [all, { label: "Trash", icon: "lucide:trash-2" }];
  if (archive === "1") return [all, { label: "Archive", icon: "lucide:archive" }];
  if (category === "none") return [all, { label: "Unsorted", icon: "lucide:line-squiggle" }];
  if (typeof category === "string") {
    // From the top category down to this one, each a link
    const path: Crumb[] = [];
    for (let c = categories.value.find((e) => e.id === category); c; ) {
      path.unshift({ label: c.name, icon: "lucide:shopping-basket", query: { category: c.id } });
      const parentId = c.parentId;
      c = parentId ? categories.value.find((e) => e.id === parentId) : undefined;
    }
    return [all, ...(path.length ? path : [{ label: "Unknown basket", icon: "lucide:shopping-basket" }])];
  }
  if (typeof label === "string") {
    const name = labels.value.find((l) => l.id === label)?.name ?? "Unknown ribbon";
    return [all, { label: "Ribbons" }, { label: name, icon: "lucide:ribbon" }];
  }
  if (typeof tag === "string") return [all, { label: "Stitches" }, { label: tag, icon: "lucide:hash" }];
  return [{ label: "All knots", icon: "lucide:layout-grid" }];
});
</script>

<template>
  <nav class="breadcrumbs text-sm min-w-0" aria-label="Breadcrumbs">
    <ul>
      <li v-for="(c, i) in crumbs" :key="i">
        <RouterLink v-if="c.query && i < crumbs.length - 1" :to="{ query: c.query }" class="gap-1">
          <Icon v-if="c.icon" :icon="c.icon" />
          {{ c.label }}
        </RouterLink>
        <span
          v-else
          class="inline-flex items-center gap-1"
          :class="i === crumbs.length - 1 ? 'font-semibold' : 'text-soft'"
          :aria-current="i === crumbs.length - 1 ? 'page' : undefined"
        >
          <Icon v-if="c.icon" :icon="c.icon" />
          {{ c.label }}
        </span>
      </li>
    </ul>
  </nav>
</template>
