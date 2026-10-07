import { defineStore } from "pinia";
import { ref } from "vue";

// Images picked from the new-knot menus (+ button, New knot), handed to the editor that
// /editor?type=image opens. The picker must open on the click itself (browsers allow nothing
// else), so the files are picked first, then the editor opens with them
export const useNewKnotStore = defineStore("newKnot", () => {
  const images = ref<File[]>([]);
  // The files, once: a reload of the page doesn't add them again
  function take() {
    const files = images.value;
    images.value = [];
    return files;
  }
  return { images, take };
});
