import { renderPreview } from "@/lib/markdownPreview";
import { describe, expect, it } from "vitest";

const EMBED = ':::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ" width="919"} :::';

// The class of each YouTube badge in the HTML, in order
const badges = (html: string) =>
  Array.from(html.matchAll(/<span class="([^"]*)" data-youtube>/g), (m) => m[1]);

describe("renderPreview", () => {
  it("shows a YouTube embed as a badge, alone on its line", () => {
    const html = renderPreview(`${EMBED}\nSome caption\nSome text here`);
    expect(html).toMatch(
      /^<p><span [^>]*data-youtube><svg[^>]*>.+<\/svg>YouTube<\/span><\/p>\n<p>Some caption<br>\nSome text here<\/p>/,
    );
    expect(html).not.toContain(":::");
    expect(html).not.toContain("youtube.com");
  });

  it("is a block of its own, so it never joins a table or a list above it", () => {
    const table = renderPreview(`| Film | Minutes |\n| --- | --- |\n| Bunny | 10 |\n${EMBED}`);
    expect(table).toMatch(/<\/table>\n<p><span [^>]*data-youtube>/);
    const list = renderPreview(`- one\n- two\n${EMBED}\nCaption`);
    expect(list).toMatch(/<\/ul>\n<p><span [^>]*data-youtube>.*YouTube<\/span><\/p>\n<p>Caption<\/p>/s);
  });

  it("is DaisyUI's small badge", () => {
    expect(badges(renderPreview(EMBED))).toEqual(["badge badge-sm my-0.5 gap-1 align-middle"]);
  });

  it("leaves the embed's syntax inside a line as text (it isn't an embed there)", () => {
    expect(badges(renderPreview(`Watch ${EMBED}`))).toEqual([]);
  });

  it("shows each of several embeds", () => {
    expect(badges(renderPreview(`${EMBED}\n${EMBED}\nTwo`))).toHaveLength(2);
  });

  it("shows a collapsible section as a heading and an indented block, without its ::: lines", () => {
    const html = renderPreview(
      `:::details\n:::detailsSummary\nWatch\n:::\n:::detailsContent\nInside\n${EMBED}\n:::\n:::\nAfter`,
    );
    expect(html).not.toContain(":::");
    expect(html).toMatch(/<p class="font-semibold" data-fold-summary><span aria-hidden="true">▾ <\/span>Watch<\/p>/);
    expect(html).toMatch(/<div [^>]*data-fold>\n<p>Inside<\/p>\n<p><span [^>]*data-youtube>.*<\/div>\n<p>After<\/p>/s);
  });

  it("keeps sections inside each other, and closes one a cut preview left open", () => {
    const inner = ":::details\n:::detailsSummary\nIn\n:::\n:::detailsContent\nDeep\n:::\n:::";
    const nested = renderPreview(`:::details\n:::detailsSummary\nOut\n:::\n:::detailsContent\n${inner}\n:::\n:::`);
    expect(nested.match(/data-fold>/g)).toHaveLength(2);
    expect(nested.match(/<\/div>/g)).toHaveLength(2);
    const cut = renderPreview(":::details\n:::detailsSummary\nOut\n:::\n:::detailsContent\nCut he");
    expect(cut.match(/data-fold>/g)).toHaveLength(1);
    expect(cut.match(/<\/div>/g)).toHaveLength(1);
  });

  it("leaves other text alone", () => {
    expect(renderPreview("A ::: B")).toBe("<p>A ::: B</p>\n");
  });
});
