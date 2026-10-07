import { mapOffset, mergeMarkdown, type Lex } from "@/lib/markdownMerge";
import { Marked } from "marked";
import { describe, expect, it } from "vitest";

// Plain marked, like the editor's (which only adds its own syntax)
const marked = new Marked({ breaks: true });
const lex: Lex = (md) => new marked.Lexer(marked.defaults).lex(md);

describe("mergeMarkdown", () => {
  it("keeps unchanged blocks as written, and takes edited ones from the editor", () => {
    const raw = "* a\n* b\n\nText\n\n__bold__";
    const base = "- a\n- b\n\nText\n\n**bold**";
    const rich = "- a\n- b\n\nText!\n\n**bold**";
    expect(mergeMarkdown(raw, base, rich, lex)).toBe("* a\n* b\n\nText!\n\n__bold__");
  });

  it("adds new blocks and drops removed ones", () => {
    const raw = "* a\n\nGone\n\nLast";
    const base = "- a\n\nGone\n\nLast";
    const rich = "- a\n\nLast\n\n# New";
    expect(mergeMarkdown(raw, base, rich, lex)).toBe("* a\n\nLast\n\n# New");
  });

  it("keeps the blank lines as written between unchanged blocks", () => {
    const raw = "A\n\n\n\nB";
    const base = "A\n\nB";
    expect(mergeMarkdown(raw, base, "A\n\nB!", lex)).toBe("A\n\n\n\nB!");
  });

  it("uses the editor's text when the blocks can't be paired", () => {
    expect(mergeMarkdown("A\n\nB", "A", "A!", lex)).toBe("A!");
  });

  it("gives the editor's text when everything changed", () => {
    expect(mergeMarkdown("* a", "- a", "# b", lex)).toBe("# b");
  });
});

describe("mapOffset", () => {
  it("is the same place in the same text", () => {
    expect(mapOffset("abc", "abc", 2)).toBe(2);
  });

  it("follows the text around changed markers", () => {
    // After "b" in "- a\n- b" is after "b" in "* a\n* b"
    expect(mapOffset("- a\n- b", "* a\n* b", 7)).toBe(7);
    // After "Text" in "**Text** end" is after "Text" in "__Text__ end"
    expect(mapOffset("**Text** end", "__Text__ end", 6)).toBe(6);
  });

  it("maps over inserted and removed text", () => {
    expect(mapOffset("Hello world", "Hello big world", 8)).toBe(12); // in "world"
    expect(mapOffset("Hello big world", "Hello world", 8)).toBe(6); // in removed "big"
  });

  it("stays within the other text", () => {
    expect(mapOffset("abcdef", "ab", 6)).toBe(2);
  });
});
