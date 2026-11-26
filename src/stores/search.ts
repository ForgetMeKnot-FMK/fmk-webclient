import { emptySearch } from "@/lib/knotSearch";
import { refDebounced } from "@vueuse/core";
import { defineStore } from "pinia";
import { computed, ref } from "vue";

const DEBOUNCE_MS = 200;

/**
 * Knot search.
 *
 * Used by the search bars and the index.
 * Not included as a part of the index so we can re-render the search bar in isolation.
 * The input for the search is debounced by 200ms (see `DEBOUNCE_MS`).
 */
export const useSearchStore = defineStore("search", () => {
  const search = ref(emptySearch());
  const applied = refDebounced(search, DEBOUNCE_MS);
  // Typed but not applied yet: skeleton cards show (SearchSkeleton)
  const searching = computed(() => search.value !== applied.value);
  return { search, applied, searching };
});
