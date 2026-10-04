import { useMemoize } from "@vueuse/core";
import MarkdownIt from "markdown-it";

// Card previews: Markdown to HTML (markdown-it). Raw HTML is escaped, not rendered. Links and
// images are left as text: the card is a link itself, and an image could load from anywhere
const md = new MarkdownIt({ html: false, linkify: false, breaks: true }).disable([
  "link",
  "image",
  "autolink",
]);

// Cached by text (VueUse's useMemoize): a card that comes back (search, sync, scrolling back
// into view) doesn't render its Markdown again. Previews are at most 300 characters
export const renderPreview = useMemoize((markdown: string) => md.render(markdown));
