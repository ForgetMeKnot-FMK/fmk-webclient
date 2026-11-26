import { shareMarkdown, type Share } from "@/lib/shareInbox";

/**
 * Pasting from the clipboard can fail if the clipboard cannot be read
 * (nothing in the clipboard, permission issues, etc.).
 *
 * This is used to report the error back to the user.
 */
export class PasteError extends Error {}

/**
 * Reads from the clipboard to create a fresh knot.
 *
 * This is for the "Paste as knot" in the knot creation menus.
 *
 * @returns {Promise<{ markdown: string, files: File[] }>} The fresh knot's initial data
 * @throws {PasteError} When the clipboard can't be read, or has nothing to paste
 */
export async function readClipboardKnot(): Promise<{ markdown: string; files: File[] }> {
  let text = "";
  const files: File[] = [];
  try {
    if (navigator.clipboard?.read) {
      for (const item of await navigator.clipboard.read()) {
        const image = item.types.find((t) => t.startsWith("image/"));
        if (image) {
          const blob = await item.getType(image);
          files.push(new File([blob], `pasted.${image.split("/")[1]}`, { type: image }));
        } else if (item.types.includes("text/plain") && !text)
          text = await (await item.getType("text/plain")).text();
      }
    } else text = await navigator.clipboard.readText();
  } catch {
    throw new PasteError("Couldn't read the clipboard. Allow pasting, then try again.");
  }
  const trimmed = text.trim();
  const link = /^https?:\/\/\S+$/.test(trimmed);
  const share: Share = { title: "", text: link ? "" : text, url: link ? trimmed : "", files };
  const markdown = shareMarkdown(share);
  if (!markdown && !files.length) {
    throw new PasteError("Nothing to paste, clipboard empty.");
  }
  return { markdown, files };
}
