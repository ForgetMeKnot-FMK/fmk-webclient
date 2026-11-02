import { shareMarkdown, type Share } from "@/lib/shareInbox";

// A clipboard the app can't read (permission refused, nothing in it); its message is for the user
export class PasteError extends Error {}

/**
 * Reads the clipboard for a new knot ("Paste as knot" in the new-knot menus): for browsers
 * without the share menu (Firefox on Android), copy in any app, then paste here. Must be called
 * from a click (browsers only let a page read the clipboard then).
 *
 * 1. Read every item (`clipboard.read`): images become files, text is kept. Where a browser
 *    can't read items, read the text only (`clipboard.readText`).
 * 2. A text that is only a link becomes the link (written `<https://…>`); other text stays as
 *    written.
 * 3. Give the new knot's Markdown (`shareMarkdown`) and its images, as a share would.
 *
 * Example: "https://example.com/dal" copied gives the Markdown "<https://example.com/dal>".
 *
 * @returns {Promise<{ markdown: string, files: File[] }>} The new knot's start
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
  if (!markdown && !files.length) throw new PasteError("Nothing to paste: the clipboard is empty.");
  return { markdown, files };
}
