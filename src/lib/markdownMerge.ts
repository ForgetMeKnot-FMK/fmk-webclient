import { diffArrays, diffChars } from "diff";

// Top-level tokens of a Markdown text, as the rich editor's parser (marked) reads it. Each has
// its source text (`raw`); "space" tokens are the blank lines between blocks
export type Lex = (markdown: string) => { type: string; raw: string }[];

// A block of a Markdown text: its source, and the blank lines after it
type Block = { text: string; sep: string };

/**
 * Splits Markdown into its top-level blocks (paragraphs, headings, lists,
 * tables, code blocks...), keeping the exact source of each.
 *
 * Example: "# A\n\n- b\n- c\n" gives "# A" (sep "\n\n") and "- b\n- c"
 * (sep "\n").
 *
 * @param {string} markdown The Markdown
 * @param {Lex} lex The editor's lexer
 * @returns {{ lead: string, blocks: Block[] }} Blank lines before the first
 *   block, and the blocks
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
 * The knot's Markdown after an edit in the rich editor, changing as little of
 * the text as written as it can. The editor writes Markdown its own way (for
 * example `*` bullets become `-`), so only the blocks that were edited take
 * its form.
 *
 * 1. Split three texts into blocks: `raw` (as written), `base` (the editor's
 *    Markdown of `raw`, before the edit) and `rich` (the editor's Markdown
 *    now). `raw` and `base` have the same blocks, in other forms.
 * 2. Compare the blocks of `base` and `rich` (jsdiff).
 * 3. A block that didn't change is taken from `raw`, as written. A new or
 *    changed one is taken from `rich`. Blank lines as written stay. Between
 *    blocks that weren't next to each other before, there is at least one.
 * 4. If `raw` and `base` don't split into the same number of blocks, the
 *    blocks can't be paired: `rich` is used as it is.
 *
 * Example: raw "* a\n\nText", base "- a\n\nText", and "Text" edited to
 * "Text!" in Rich: the result is "* a\n\nText!".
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

  // Each block of the result, with where it comes from
  const picked: (Block & { from: "raw" | "rich"; at: number })[] = [];
  let i = 0; // in `before` (and `written`)
  let j = 0; // in `now`
  const parts = diffArrays(
    before.map((b) => b.text),
    now.map((b) => b.text),
  );
  for (const part of parts) {
    if (part.removed) i += part.count!;
    else if (part.added)
      for (let k = 0; k < part.count!; k++, j++) picked.push({ ...now[j]!, from: "rich", at: j });
    else
      for (let k = 0; k < part.count!; k++, i++, j++)
        picked.push({ ...written.blocks[i]!, from: "raw", at: i });
  }
  // A block's own separator fits before the block that followed it in its text, and blank lines
  // fit anywhere. Otherwise (a single newline, before another block now): one blank line
  let out = written.lead;
  picked.forEach((b, k) => {
    const next = picked[k + 1];
    const neighbours = next && next.from === b.from && next.at === b.at + 1;
    out += b.text + (!next || neighbours || b.sep.includes("\n\n") ? b.sep : "\n\n");
  });
  // The end: the editor's own blank lines (or none)
  return out.replace(/\n*$/, rich.match(/\n*$/)![0]);
}

/**
 * Finds the place in `to` that matches a place in `from`, two versions of the
 * same text (jsdiff, by character). Text only in `from` maps to where it
 * would have been in `to`.
 *
 * Example: in "- a\n- b", offset 7 (the end) maps to 7 in "* a\n* b".
 *
 * @param {string} from The text the offset is in
 * @param {string} to The other version
 * @param {number} offset A place in `from` (0 to its length)
 * @returns {number} The place in `to`
 */
export function mapOffset(from: string, to: string, offset: number): number {
  if (from === to) return offset;
  let a = 0; // in `from`
  let b = 0; // in `to`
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
