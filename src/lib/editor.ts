import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { Highlight } from "@tiptap/extension-highlight";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Mathematics } from "@tiptap/extension-mathematics";
import { TableKit } from "@tiptap/extension-table";
import { Typography } from "@tiptap/extension-typography";
import { Youtube } from "@tiptap/extension-youtube";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { StarterKit } from "@tiptap/starter-kit";
import type { Extensions } from "@tiptap/core";
// Code highlighting colors: code blocks sit on DaisyUI's `neutral` (dark in most themes)
import "highlight.js/styles/github-dark.css";
import "katex/dist/katex.min.css";
import { common, createLowlight } from "lowlight";

/**
 * The rich editor's extensions. Each one saves itself as Markdown (`@tiptap/markdown`),
 * so whatever the editor shows survives a save. Features Markdown can't hold are left
 * out: table cells can't be merged or resized.
 *
 * Plain Tiptap has no styles of its own: the editor gets `prose` (Tailwind Typography),
 * and the classes below lay out what `prose` doesn't know.
 *
 * @returns {Extensions} The extensions, for `useEditor`
 */
export function editorExtensions(): Extensions {
  return [
    // Its code block is replaced by the highlighted one below
    StarterKit.configure({ codeBlock: false, link: { openOnClick: false } }),
    CodeBlockLowlight.configure({ lowlight: createLowlight(common) }),
    // Checkbox and text on one line
    TaskList.configure({ HTMLAttributes: { class: "list-none pl-0" } }),
    TaskItem.configure({
      nested: true,
      HTMLAttributes: { class: "flex items-start gap-2 pl-0 [&>div]:flex-1 [&>div>p]:my-0" },
    }),
    // DaisyUI's table, not `prose`'s
    TableKit.configure({
      table: {
        resizable: false,
        // Lines between columns too (DaisyUI's table only has them between rows): on each cell
        // after the first, so the table's edges keep only its own border. All lines use the
        // theme's border width (`--border`), like DaisyUI's row lines
        HTMLAttributes: {
          class:
            "not-prose table table-sm w-auto my-4 border-(length:--border) border-base-300 [&_:is(th,td)+:is(th,td)]:border-l-(length:--border) [&_:is(th,td)]:border-base-300",
        },
      },
    }),
    Image,
    Highlight,
    Mathematics,
    // The toggle is an empty button: ▸ closed, ▾ open (Tiptap adds `is-open`)
    Details.configure({
      HTMLAttributes: {
        class:
          "flex gap-2 rounded-box border border-base-300 px-3 py-1 [&>div]:flex-1 [&>button]:cursor-pointer [&>button]:self-start [&>button]:before:content-['▸'] [&.is-open>button]:before:content-['▾']",
      },
    }),
    DetailsSummary.configure({ HTMLAttributes: { class: "font-semibold list-none" } }),
    DetailsContent,
    // Pasting a YouTube link embeds it. No cookies; YouTube still sees which video is opened
    Youtube.configure({ nocookie: true, HTMLAttributes: { class: "w-full aspect-video h-auto" } }),
    // Smart quotes, dashes and arrows
    Typography,
    Placeholder.configure({ placeholder: "Start typing..." }),
    Markdown,
  ];
}
