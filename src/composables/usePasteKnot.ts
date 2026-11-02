import { PasteError, readClipboardKnot } from "@/lib/pasteKnot";
import { useNewKnotStore } from "@/stores/newKnot";
import { useToastsStore } from "@/stores/toasts";
import { useRouter } from "vue-router";

/**
 * "Paste as knot" in the new-knot menus: a new knot from what the clipboard holds (text, a link
 * or an image). It opens in the editor as a share's Edit does (`/editor?type=shared`), and saves
 * like typing. A clipboard that can't be read, or is empty, shows a toast.
 *
 * @returns {{ paste: () => Promise<void> }} Call `paste` from the menu entry's click
 */
export function usePasteKnot() {
  const router = useRouter();
  const newKnot = useNewKnotStore();
  const toasts = useToastsStore();

  async function paste() {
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
