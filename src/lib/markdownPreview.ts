/* Script-generated from `scripts/icon-bundle.ts` */
import icons from "@/assets/icons.json";
import type { IconifyJSON } from "@iconify/vue/offline";
import { useMemoize } from "@vueuse/core";
import MarkdownIt from "markdown-it";

/**
 **************************************************************************************************
 *************************************** Knot Card Previews ***************************************
 **************************************************************************************************
 *
 * The rendered preview text is HTML, converted from the knot's markdown contents.
 * The markdown itself is obtained from a knot's attributes.
 *
 * Links inside the preview is rendered as text, to not interfere with the card
 * itself being a link.
 *
 * For external images inside the preview text, only the alt text is shown.
 */

const md = new MarkdownIt({ html: false, linkify: false, breaks: true }).disable([
  "link",
  "autolink",
]);
md.renderer.rules.image = (tokens, i) => md.utils.escapeHtml(tokens[i]!.content);

/**
 * A YouTube embed in the rich editor (see `KnotYoutube`) is rendered on a separate line.
 *
 * Note: If it is not in a separate line, it is rendered as plaintext.
 */
const YOUTUBE = /^:::youtube\b[^\n]*?:::[ \t]*(?:\n|$)/gm;

/**
 * Private-use Unicode character, used as a stand-in for a YT embed while it renders.
 */
const MARK = "\uE001";

/**
 * The YT embed badge icon.
 *
 * Uses DaisyUI's badge component.
 */
const YOUTUBE_ICON = "lucide:youtube";
const [prefix, name] = YOUTUBE_ICON.split(":") as [string, string];
const youtubeIcon = (icons as unknown as IconifyJSON[]).find((s) => s.prefix === prefix)?.icons[
  name
]?.body;

/* The YT embed badge element */
const YOUTUBE_BADGE =
  `<span class="badge badge-sm my-0.5 gap-1 align-middle" data-youtube>` +
  `<svg viewBox="0 0 24 24" class="size-3" aria-hidden="true">${youtubeIcon ?? ""}</svg>` +
  `YouTube</span>`;

/**
 * Collapsible sections in the rich editor, written in the following form:
 *
 * :::details
 * :::detailsSummary
 *  <SUMMARY>
 * :::
 * :::detailsContent
 *  <CONTENTS>
 * :::
 * :::
 */
const FOLD_LINE = /^[ \t]*:::(details|detailsSummary|detailsContent)?[ \t]*$/;

/**
 * Private-use Unicode characters, used as stand-ins for the collapsible section
 * elements, while the collapsible section renders.
 */
const FOLD_OPEN = "\uE002";
const FOLD_CLOSE = "\uE003";
const FOLD_SUMMARY = "\uE004";

/**
 * Adds invisible markers to the collapsible sections for rendering.
 *
 * Steps:
 * 1. The summary is put after the `FOLD_SUMMARY` marker, then one `:::`
 * 2. The contents are put in-between the `FOLD_OPEN` and `FOLD_CLOSE` markers.
 *
 * Sections can be nested, and since the card preview is truncated, any abrupt
 * stops to any collapsible section (unclosed) in the preview must be closed before
 * it can be rendered.
 *
 * Example:
 *
 * ":::details\n:::detailsSummary\nWatch\n:::\n:::detailsContent\nText\n:::\n:::"
 *
 * will give us:
 * + The summary marker with "Watch"
 * + Then "Text" between the open and close markers.
 *
 * @param {string} markdown The preview markdown
 * @returns {string} The preview markdown, with markers added
 */
function markFolds(markdown: string): string {
  const open: string[] = [];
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
  for (const part of open.reverse())
    if (part === "detailsContent") out.push(`\n\n${FOLD_CLOSE}\n\n`);
  return out.join("\n");
}

/**
 * Rendering map for the collapsible summary with a regex matching the marker-containing
 * text, mapped to the HTML that will replace it.
 */
const FOLD_HTML: [RegExp, string][] = [
  [
    new RegExp(`<p>${FOLD_OPEN}</p>`, "g"),
    `<div class="space-y-1.5 border-l-2 border-base-content/20 pl-2" data-fold>`,
  ],
  [new RegExp(`<p>${FOLD_CLOSE}</p>`, "g"), "</div>"],
  [
    new RegExp(`<p>${FOLD_SUMMARY}`, "g"),
    `<p class="font-semibold" data-fold-summary><span aria-hidden="true">▾ </span>`,
  ],
];

/**
 * The card preview, in HTML.
 *
 * Steps:
 * 1. Each YT embed is turned into a separate marked block.
 * 2. Each collapsible section is turned into marked blocks (see `markFolds`).
 * 3. Render the markdown, which now has markers.
 * 4. Replace the markers with its corresponding HTML (see `FOLD_HTML`).
 *
 * Note: We use `useMemoize` to cache the card preview HTML by the preview text.
 * This is to not re-render when a card is mounted again after a previous render.
 * This cache is not cleared during the current session.
 *
 * TODO: Switch to an LRU cache would be better for long-running sessions
 * with a LOT of knots.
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
