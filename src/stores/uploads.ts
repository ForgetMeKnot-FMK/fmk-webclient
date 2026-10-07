import { defineStore } from "pinia";
import { reactive } from "vue";

// Blobs (images) being uploaded, and how far each is (0 to 1). The outbox sets it while it
// sends a blob; the editor's image shows it over the picture
export const useUploadsStore = defineStore("uploads", () => {
  const progress = reactive(new Map<string, number>());
  const set = (id: string, fraction: number) => progress.set(id, fraction);
  const done = (id: string) => progress.delete(id);
  return { progress, set, done };
});
