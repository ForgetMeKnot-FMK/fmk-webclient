import { defineStore } from "pinia";
import { ref } from "vue";

const SHOW_MS = 5_000;

export type Toast = { id: number; message: string; kind: "error" | "info" };

/**
 * Wrapper around DaisyUI's `toast`.
 *
 * Rendered by `ToastHost` in `App.vue`.
 * This is mostly for showing error messages,
 * but can be used for info messages too.
 */
export const useToastsStore = defineStore("toasts", () => {
  const toasts = ref<Toast[]>([]);
  let nextId = 1;

  const dismiss = (id: number) => (toasts.value = toasts.value.filter((t) => t.id !== id));

  /**
   * Shows a message for 5 seconds (can be dismissed).
   *
   * Example: `show("Coconut file removed.", "error")`.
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
