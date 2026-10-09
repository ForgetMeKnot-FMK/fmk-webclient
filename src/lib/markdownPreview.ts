import icons from "@/assets/icons.json"; // written by scripts/icon-bundle.ts
import type { IconifyJSON } from "@iconify/vue/offline";
import { useMemoize } from "@vueuse/core";
import MarkdownIt from "markdown-it";

// Card previews: Markdown to HTML (markdown-it). Raw HTML is escaped, not rendered. Links are
// left as text (the card is a link itself). Images show as their alt text: an image could load
// from anywhere, and a knot's own images are encrypted
const md = new MarkdownIt({ html: false, linkify: false, breaks: true }).disable([
  "link",
  "autolink",
]);
md.renderer.rules.image = (tokens, i) => md.utils.escapeHtml(tokens[i]!.content);

// A YouTube embed, as the rich editor writes it: `:::youtube {src="…" width="…"} :::`, on a line
// of its own (elsewhere in a line it is just text)
const YOUTUBE = /^:::youtube\b[^\n]*?:::[ \t]*(?:\n|$)/gm;
// Stands in for an embed while markdown-it renders (a private-use character: no text has it)
const MARK = "\uE001";

// The embed's badge: the YouTube icon and its name, as DaisyUI's small badge. The icon comes
// from the bundled icons (the name is written in full, for scripts/icon-bundle.ts)
const YOUTUBE_ICON = "lucide:youtube";
const [prefix, name] = YOUTUBE_ICON.split(":") as [string, string];
const youtubeIcon = (icons as unknown as IconifyJSON[]).find((s) => s.prefix === prefix)?.icons[
  name
]?.body;
// The embed's badge, alone on its line
const YOUTUBE_BADGE =
  `<span class="badge badge-sm my-0.5 gap-1 align-middle" data-youtube>` +
  `<svg viewBox="0 0 24 24" class="size-3" aria-hidden="true">${youtubeIcon ?? ""}</svg>` +
  `YouTube</span>`;

// Collapsible sections, as the rich editor writes them: `:::details`, then `:::detailsSummary`
// and `:::detailsContent`, each closed by a `:::` line
const FOLD_LINE = /^[ \t]*:::(details|detailsSummary|detailsContent)?[ \t]*$/;
// Marks for a section's parts while markdown-it renders (private-use characters, like MARK)
const FOLD_OPEN = "\uE002";
const FOLD_CLOSE = "\uE003";
const FOLD_SUMMARY = "\uE004";

/**
 * Turns collapsible sections into marks, each in a block of its own: the summary's first line
 * gets FOLD_SUMMARY, and the content goes between FOLD_OPEN and FOLD_CLOSE. The `:::` lines go.
 * Sections can be inside each other. A preview cut short (300 characters) closes what is open.
 *
 * Example: ":::details\n:::detailsSummary\nWatch\n:::\n:::detailsContent\nText\n:::\n:::"
 * gives the summary mark with "Watch", then "Text" between the open and close marks.
 *
 * @param {string} markdown The preview
 * @returns {string} The preview with marks
 */
function markFolds(markdown: string) {
  const open: string[] = []; // the parts open now, innermost last
  const out: string[] = [];
  let summaryStarts = false;
  for (const line of markdown.split("\n")) {
    const fold = FOLD_LINE.exec(line);
    if (!fold) {
      out.push(summaryStarts ? `\n\n${FOLD_SUMMARY}${line}` : line);
      summaryStarts = false;
      continue;
    }
    const part = fold[1];
    if (part) open.push(part);
    if (part === "detailsSummary") summaryStarts = true;
    if (part === "detailsContent") out.push(`\n\n${FOLD_OPEN}\n\n`);
    if (!part && open.pop() === "detailsContent") out.push(`\n\n${FOLD_CLOSE}\n\n`);
  }
  for (const part of open.reverse()) if (part === "detailsContent") out.push(`\n\n${FOLD_CLOSE}\n\n`);
  return out.join("\n");
}

// The section's look: the summary as a small heading with an open fold's arrow, and the content
// indented behind a thin line (the card shows it all: nothing folds there)
const FOLD_HTML: [RegExp, string][] = [
  [new RegExp(`<p>${FOLD_OPEN}</p>`, "g"), `<div class="space-y-1.5 border-l-2 border-base-content/20 pl-2" data-fold>`],
  [new RegExp(`<p>${FOLD_CLOSE}</p>`, "g"), "</div>"],
  [new RegExp(`<p>${FOLD_SUMMARY}`, "g"), `<p class="font-semibold" data-fold-summary><span aria-hidden="true">▾ </span>`],
];

/**
 * A card preview as HTML.
 *
 * 1. Each YouTube embed becomes a mark in a block of its own, as in the editor (previews have
 *    no blank lines: an embed would join a table or a list above it, or the text below it).
 * 2. Collapsible sections become marks too (`markFolds`).
 * 3. Render the Markdown.
 * 4. Each mark becomes its HTML: the YouTube badge, and the section's summary and content
 *    (`FOLD_HTML`).
 *
 * Example: ":::youtube {src=\"…\"} :::\nSome caption" gives the badge on its own line, then
 * "Some caption" below it.
 *
 * Cached by text (VueUse's useMemoize): a card that comes back (search, sync, scrolling back
 * into view) doesn't render its Markdown again. Previews are at most 300 characters
 *
 * @param {string} markdown The card's preview (see `previewOf`)
 * @returns {string} The HTML
 */
export const renderPreview = useMemoize((markdown: string) =>
  FOLD_HTML.reduce(
    (html, [mark, tag]) => html.replace(mark, tag),
    md.render(markFolds(markdown.replace(YOUTUBE, `\n\n${MARK}\n\n`))),
  ).replaceAll(MARK, YOUTUBE_BADGE),
);
