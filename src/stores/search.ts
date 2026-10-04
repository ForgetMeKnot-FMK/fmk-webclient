import { emptySearch } from "@/lib/knotSearch";
import { refDebounced } from "@vueuse/core";
import { defineStore } from "pinia";
import { computed, ref } from "vue";

const DEBOUNCE_MS = 200;

// The index's search, shared by the search bars and the index. Kept here (not in the index
// page) so typing only re-renders the search bar: the page, with all its cards, re-renders
// only when `applied` changes, a moment after typing stops
export const useSearchStore = defineStore("search", () => {
  const search = ref(emptySearch());
  const applied = refDebounced(search, DEBOUNCE_MS);
  // Typed but not applied yet: skeleton cards show (SearchSkeleton)
  const searching = computed(() => search.value !== applied.value);
  return { search, applied, searching };
});
