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

// Cached by text (VueUse's useMemoize): a card that comes back (search, sync, scrolling back
// into view) doesn't render its Markdown again. Previews are at most 300 characters
export const renderPreview = useMemoize((markdown: string) => md.render(markdown));
