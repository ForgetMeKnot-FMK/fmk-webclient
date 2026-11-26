import { defineStore } from "pinia";
import { ref } from "vue";

/**
 * For images picked from the new-knot menus or shared from another app.
 *
 * Whenever an image-type knot is created, a file picker opens first.
 *
 * The picked images will then be handed over to the editor with `/editor?type=image`.
 *
 * For shared images from other apps (PWA), it is handed over with `/editor?type=shared`.
 */
export const useNewKnotStore = defineStore("newKnot", () => {
  const images = ref<File[]>([]);
  const shared = ref<{ markdown: string; files: File[] } | null>(null);

  /**
   * Takes (moves) the files from the store, when the image picker was used
   * for new image-type knots.
   *
   * The files are not available in the store after they have been taken.
   *
   * @returns {File[]}  The files taken from the store
   */
  function take() {
    const files = images.value;
    images.value = [];
    return files;
  }

  /**
   * Takes (moves) the markdown and the files from the store,
   * when the images were shared from other apps (PWA).
   *
   * The files are not available in the store after they have been taken.
   *
   * @returns {{ markdown: string; files: File[] } | null } The markdown and files
   *          from the store, `null` if nothing was shared
   */
  function takeShared(): { markdown: string; files: File[] } | null {
    const share = shared.value;
    shared.value = null;
    return share;
  }
  return { images, shared, take, takeShared };
});
