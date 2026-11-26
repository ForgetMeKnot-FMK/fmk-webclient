import { PasteError, readClipboardKnot } from "@/lib/pasteKnot";
import { useNewKnotStore } from "@/stores/newKnot";
import { useToastsStore } from "@/stores/toasts";
import { useRouter } from "vue-router";

/**
 * The "Paste as knot" option in the knot creation menu.
 *
 * If there is some content in the clipboard (e.g. text, link, or image), it will use that
 * to create a new knot. The editor will work the same as how it would when we use the share
 * menu (PWA).
 *
 * If the clipboard cannot be read, we show a toast.
 *
 * @returns {{ paste: () => Promise<void> }} Calls `paste` from the menu entry's click
 */
export function usePasteKnot(): { paste: () => Promise<void> } {
  const router = useRouter();
  const newKnot = useNewKnotStore();
  const toasts = useToastsStore();

  /**
   * Reads from the clipboard and passes it to the editor via a "share" (`/editor?type=shared`).
   *
   * @returns {Promise<void>}
   */
  async function paste(): Promise<void> {
    try {
      newKnot.shared = await readClipboardKnot();
    } catch (e) {
      toasts.error(e instanceof PasteError ? e.message : "Couldn't paste that.");
      return;
    }
    await router.push("/editor?type=shared");
  }

  return { paste };
}
