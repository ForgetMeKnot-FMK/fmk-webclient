import { defineStore } from "pinia";
import { ref } from "vue";

const SHOW_MS = 5_000;

export type Toast = { id: number; message: string; kind: "error" | "info" };

// Short messages in a corner of the screen (DaisyUI `toast`, shown by ToastHost in App.vue),
// mostly for errors of actions: a change that couldn't be saved, a delete that failed... Errors
// that leave a page with nothing to show (a list that couldn't load) stay in that page. `info`
// is for news that needs no action
export const useToastsStore = defineStore("toasts", () => {
  const toasts = ref<Toast[]>([]);
  let nextId = 1;

  const dismiss = (id: number) => (toasts.value = toasts.value.filter((t) => t.id !== id));

  /**
   * Shows a message for 5 seconds (or until it is clicked away).
   *
   * Example: `show("Couldn't save that change. It slipped loose.", "error")`.
   *
   * @param {string} message What happened, as one or two short sentences
   * @param {"error" | "info"} kind How it looks
   */
  function show(message: string, kind: Toast["kind"]) {
    const id = nextId++;
    toasts.value = [...toasts.value, { id, message, kind }];
    setTimeout(() => dismiss(id), SHOW_MS);
  }
  const error = (message: string) => show(message, "error");
  const info = (message: string) => show(message, "info");

  return { toasts, error, info, dismiss };
});
