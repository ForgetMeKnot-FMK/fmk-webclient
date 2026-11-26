import { mapOffset } from "@/lib/markdownMerge";
import type { Editor } from "@tiptap/core";

/**
 * This is a Unicode private use character (will not be typed).
 * We use it to keep track of our cursor, when switching back and forth
 * between the rich and plain editors. Throughout this file, it will be
 * referred to as a "marker".
 */
const MARK = "";

/**
 * The leading syntax of a line, i.e. what a line can start with.
 *
 * Can be:
 * 1. Headings with `#`
 * 2. Quotes with `>`
 * 3. List bullets with `-`, `+` or `*`
 * 4. Numbered lists
 * 5. Task items with `- [ ]`
 */
const LINE_PREFIX = /^[ \t]*(?:(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)*/;

/**
 * Get the rich editor's cursor position,
 * for when we switch editors from plain -> rich.
 *
 * Steps:
 * 1. Place a marker (see `MARK`) at the current position of the cursor, from the
 *    current offset in the markdown itself.
 * 2. If it is the start of a line, we place the marker AFTER the line's syntax
 *    (`#`, `- [ ], etc.), so that we don't accidentally change its rendering.
 * 3. We parse the markdown with the marker included, and locate the marker's
 *    position in the result. If we cannot find it, the position is `null`.
 * 4. We return this value as the ProseMirror position of the cursor
 *    in the rich document.
 *
 * Example case:
 *
 * If we have:
 *
 * "# Title\n\nText",
 *               ^
 * We will get the cursor position to be at 11 (after "Te" in "Text")
 *
 * @param {Editor} editor The rich editor, showing `markdown`
 * @param {string} markdown The knot's Markdown
 * @param {number} offset Markdown offset value (how much to skip)
 * @returns {number | null} The position, or null when it can't be found
 */
export function richPosFor(editor: Editor, markdown: string, offset: number): number | null {
  const lineStart = markdown.lastIndexOf("\n", offset - 1) + 1;
  const prefix = LINE_PREFIX.exec(markdown.slice(lineStart))![0].length;
  const at = Math.max(offset, lineStart + prefix);
  try {
    const json = editor.markdown!.parse(markdown.slice(0, at) + MARK + markdown.slice(at));
    let pos: number | null = null;
    editor.schema.nodeFromJSON(json).descendants((node, p) => {
      const i = node.isText ? node.text!.indexOf(MARK) : -1;
      if (i >= 0) pos = p + i;
      return pos === null;
    });
    return pos === null ? null : Math.min(pos, editor.state.doc.content.size);
  } catch {
    return null;
  }
}

/**
 * Get the rich editor's cursor position,
 * for when we switch editors from rich -> plain.
 *
 * Steps:
 * 1. Place a marker (see `MARK`) at the current position of the cursor, from the
 *    rich editor's `editor` object.
 * 2. Write the editor as markdown, and after the switch to the plain editor,
 *    return the offset at which we can find the marker. If not found, we return
 *    0 (start of the document).
 *
 * Example case:
 *
 * If we have the cursor positioned after "Te" in "Text" in the following:
 *
 * ```md
 * # Title
 *
 * Text
 * ```
 *
 * We will get the offset value to be at 11.
 *
 * @param {Editor} editor The rich editor
 * @param {string} markdown The knot's Markdown, as Plain mode shows it
 * @returns {number} The offset in `markdown` (0 when it can't be found)
 */
export function markdownOffsetFor(editor: Editor, markdown: string): number {
  try {
    const tr = editor.state.tr.insertText(MARK, editor.state.selection.from);
    const withMark = editor.markdown!.serialize(tr.doc.toJSON());
    const at = withMark.indexOf(MARK);
    return at < 0 ? 0 : mapOffset(withMark.replace(MARK, ""), markdown, at);
  } catch {
    return 0;
  }
}
