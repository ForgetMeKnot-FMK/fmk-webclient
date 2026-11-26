import { diffArrays, diffChars } from "diff";

/**
 * Lexer type for the top-level tokens in markdown for the rich editor.
 *
 * We use this to differentiate between "space" tokens (i.e. blank lines between blocks),
 * and regular tokens (text), and to get the plain text contents of the regular tokens.
 * In either case, `raw` will hold the actual plain text of the markdown string, and`type`
 * will be used to  denote the type of token it is.
 */
export type Lex = (markdown: string) => { type: string; raw: string }[];

/**
 * A single block of markdown, including its source text, and the blank lines
 * that come after the text (see `splitBlocks`).
 */
type Block = { text: string; sep: string };

/**
 * Split a markdown string into its top-level blocks, i.e. paragraphs, headings,
 * lists, tables, code blocks, etc. while also preserving the source.
 *
 * Example:
 * "# A\n\n- b\n- c\n"
 *
 * gives us:
 *
 * "# A" (sep "\n\n")
 * and
 * "- b\n- c" (sep "\n").
 *
 * @param {string} markdown Some markdown string
 * @param {Lex} lex The editor's lexer
 * @returns {{ lead: string, blocks: Block[] }} Blank lines before the first
 *                                              block, and the list of blocks
 */
function splitBlocks(markdown: string, lex: Lex) {
  let lead = "";
  const blocks: Block[] = [];
  for (const t of lex(markdown)) {
    if (t.type === "space") {
      if (blocks.length) blocks.at(-1)!.sep += t.raw;
      else lead += t.raw;
      continue;
    }
    const text = t.raw.replace(/\n+$/, "");
    blocks.push({ text, sep: t.raw.slice(text.length) });
  }
  return { lead, blocks };
}

/**
 * Gets the markdown for a knot, after an edit was made in the rich editor.
 *
 * This is the content we need to write when we save a knot.
 *
 * Steps:
 * 1. We split these three texts into blocks:
 *    - `raw`: Exact text content of the document
 *    - `base`: The editor's markdown text after loading `raw`
 *    - `rich`: The editor's markdown text now (after the edit)
 *    The `raw` and `base` will have the same blocks, but in different forms.
 * 2. We compare the blocks for `base` and rich` using `jsdiff`.
 * 3. We choose what to do, depending on what we find:
 *    - If the block is unmodified, we obtain its contents directly from `raw`.
 *    - If we find a new block, or a changed block, it is taken from `rich` instead.
 *    - If its a blank line, it is written as-is.
 *    - In case `raw` and `base` do not give us the same number of blocks, we cannot
 *      pair the blocks, so we use `rich` as-is.
 *
 * @param {string} raw The Markdown as written
 * @param {string} base The editor's Markdown when `raw` was loaded
 * @param {string} rich The editor's Markdown now
 * @param {Lex} lex The editor's lexer
 * @returns {string} The Markdown to save
 */
export function mergeMarkdown(raw: string, base: string, rich: string, lex: Lex): string {
  const written = splitBlocks(raw, lex);
  const before = splitBlocks(base, lex).blocks;
  if (written.blocks.length !== before.length) return rich;
  const now = splitBlocks(rich, lex).blocks;

  const picked: (Block & { from: "raw" | "rich"; at: number })[] = [];

  let i = 0;
  let j = 0;

  const parts = diffArrays(
    before.map((b) => b.text),
    now.map((b) => b.text),
  );

  for (const part of parts) {
    if (part.removed) i += part.count!;
    else if (part.added)
      for (let k = 0; k < part.count!; k++, j++) {
        picked.push({ ...now[j]!, from: "rich", at: j });
      }
    else
      for (let k = 0; k < part.count!; k++, i++, j++) {
        picked.push({ ...written.blocks[i]!, from: "raw", at: i });
      }
  }
  /**
   * Merge all the blocks back into one markdown string.
   *
   * Each block needs to preserve the gap that comes after it.
   *
   * Steps:
   * 1. We keep the gap if the next block came right after it in the same text.
   *    We also keep it if it is the last block, or if the gap already has a blank line.
   * 2. Otherwise, we use a blank line (`\n\n`). A single newline can glue two blocks together.
   *    e.g. `a\nb` will read as one paragraph.
   * 3. At the end, we use use the same trailing newlines as we find on `rich`.
   */
  let out = written.lead;
  picked.forEach((b, k) => {
    const next = picked[k + 1];
    const neighbours = next && next.from === b.from && next.at === b.at + 1;
    out += b.text + (!next || neighbours || b.sep.includes("\n\n") ? b.sep : "\n\n");
  });
  /* Trailing newlines, as it appears in `rich` */
  return out.replace(/\n*$/, rich.match(/\n*$/)![0]);
}

/**
 * Finds the offset/index of where `to` occurs in `from`,
 * where `to` and `from` are two versions of some text.
 *
 * If the text is only in `from`, it maps to the offsetwhere it "would have been", in `to`.
 *
 * Example:
 *
 * "- a\n- b", with offset 7 (end of the string)
 *
 * maps to:
 *
 * 7 in "* a\n* b".
 *
 * @param {string} from The text the offset is in
 * @param {string} to The other version
 * @param {number} offset A place in `from` (0 to its length)
 * @returns {number} The place in `to`
 */
export function mapOffset(from: string, to: string, offset: number): number {
  if (from === to) return offset;
  let a = 0;
  let b = 0;
  for (const part of diffChars(from, to)) {
    const n = part.value.length;
    if (part.added) {
      b += n;
      continue;
    }
    if (offset <= a + n) return part.removed ? b : b + (offset - a);
    a += n;
    if (!part.removed) b += n;
  }
  return Math.min(b, to.length);
}
