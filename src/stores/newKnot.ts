import { defineStore } from "pinia";
import { ref } from "vue";

// Images picked from the new-knot menus (+ button, New knot), handed to the editor that
// /editor?type=image opens. The picker must open on the click itself (browsers allow nothing
// else), so the files are picked first, then the editor opens with them.
// `shared`: a share from another app (ShareView's Edit), for /editor?type=shared
export const useNewKnotStore = defineStore("newKnot", () => {
  const images = ref<File[]>([]);
  const shared = ref<{ markdown: string; files: File[] } | null>(null);
  // The files, once: a reload of the page doesn't add them again
  function take() {
    const files = images.value;
    images.value = [];
    return files;
  }
  // The share, once (like `take`)
  function takeShared() {
    const share = shared.value;
    shared.value = null;
    return share;
  }
  return { images, shared, take, takeShared };
});
