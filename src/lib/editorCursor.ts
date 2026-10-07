import { mapOffset } from "@/lib/markdownMerge";
import type { Editor } from "@tiptap/core";

// A character no text has (Unicode private use), put where the cursor is to find it again
const MARK = "";
// A line's leading syntax: indent, heading #s, quote >, list bullets or numbers, a task's [ ]
const LINE_PREFIX = /^[ \t]*(?:(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)*/;

/**
 * Where the rich editor's cursor goes for a place in the Markdown (switching
 * from Plain to Rich).
 *
 * 1. Put a marker character at that place. At the start of a line, it goes
 *    after the line's syntax (`# `, `- [ ] `...), so the line stays a heading
 *    or a list item.
 * 2. Parse the Markdown with the marker, as the editor does, and find the
 *    marker in the result. Everything before it is the same as in the
 *    editor's document, so that is the position.
 *
 * Example: in "# Title\n\nText", offset 11 (after "Te") gives the position
 * after "Te" in the paragraph.
 *
 * @param {Editor} editor The rich editor, showing `markdown`
 * @param {string} markdown The knot's Markdown
 * @param {number} offset The place in it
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
 * Where the plain editor's cursor goes for the rich editor's cursor
 * (switching from Rich to Plain).
 *
 * 1. Put a marker character at the cursor in a copy of the document, and
 *    write it as Markdown, as the editor does. The marker's place is the
 *    cursor's place in the editor's Markdown.
 * 2. The knot's Markdown may be written another way (as typed, see
 *    useKnotMarkdown): find the same place in it (`mapOffset`).
 *
 * Example: the cursor after "Te" in a paragraph "Text" under "# Title" gives
 * offset 11 in "# Title\n\nText".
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
