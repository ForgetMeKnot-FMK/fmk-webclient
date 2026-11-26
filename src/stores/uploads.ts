import { defineStore } from "pinia";
import { reactive } from "vue";

/**
 * For blobs (images) being uploaded, and how much the upload has progressed.
 *
 * Progress is scaled from 0 to 1.
 *
 * The outbox is responsible for setting the progress as the image is being
 * sent to the server in its encrypted form.
 *
 * We maintain a mapping from the blob's ID to the upload progress, and when
 * we are done, we remove the record from the map.
 */
export const useUploadsStore = defineStore("uploads", () => {
  const progress = reactive(new Map<string, number>());
  const set = (id: string, fraction: number) => progress.set(id, fraction);
  const done = (id: string) => progress.delete(id);
  return { progress, set, done };
});
