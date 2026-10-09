<script setup lang="ts">
import { useTaxonomy } from "@/composables/useTaxonomy";
import { Icon } from "@iconify/vue/offline";
import { computed } from "vue";
import { useRoute } from "vue-router";

// One level of the category tree, as DaisyUI menu items; categories with children are
// collapsible (<details>), and render the next level with this same component.
// Clicking a name filters the index; only the arrow folds the branch (RouterLink's click
// is prevented, so the <summary> doesn't toggle). aria-current is set here, as in KnotSidebar
const props = defineProps<{ parentId: string | null }>();

const { categories } = useTaxonomy();
const route = useRoute();
const level = computed(() => categories.value.filter((c) => c.parentId === props.parentId));
const hasChildren = (id: string) => categories.value.some((c) => c.parentId === id);
</script>

<template>
  <li v-for="c in level" :key="c.id">
    <details v-if="hasChildren(c.id)" open>
      <summary :class="{ 'menu-active': route.query.category === c.id }">
        <RouterLink
          :to="{ query: { category: c.id } }"
          :aria-current="route.query.category === c.id ? 'page' : false"
          class="flex items-center gap-2 min-w-0"
        >
          <Icon icon="lucide:shopping-basket" class="shrink-0" />
          <span class="truncate">{{ c.name }}</span>
        </RouterLink>
      </summary>
      <ul>
        <CategoryTree :parent-id="c.id" />
      </ul>
    </details>
    <RouterLink
      v-else
      :to="{ query: { category: c.id } }"
      :aria-current="route.query.category === c.id ? 'page' : false"
    >
      <Icon icon="lucide:shopping-basket" class="shrink-0" />
      <span class="truncate">{{ c.name }}</span>
    </RouterLink>
  </li>
</template>
