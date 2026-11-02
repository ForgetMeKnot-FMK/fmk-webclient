import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { HardBreak } from "@tiptap/extension-hard-break";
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
import { Extension, ResizableNodeView, type Editor, type Extensions } from "@tiptap/core";
import { NodeSelection, Plugin, type EditorState, type Transaction } from "@tiptap/pm/state";
import { DOMSerializer, Fragment, type Node as PmNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { splitTicked } from "@/lib/checklist";
import { addImage, blobIdsOf, extraBlobIds, imageUrl, parseImageRef } from "@/lib/knotImages";
import { ImageError } from "@/lib/images";
import { useToastsStore } from "@/stores/toasts";
import { useUploadsStore } from "@/stores/uploads";
import { effectScope, watch } from "vue";
// Code highlighting colors: code blocks sit on DaisyUI's `neutral` (dark in most themes)
import "highlight.js/styles/github-dark.css";
import "katex/dist/katex.min.css";
import { common, createLowlight } from "lowlight";

/**
 * Adds image files to the editor: each is prepared, checked against the knot's quota,
 * encrypted and queued for upload (`addImage`), then inserted as an image node. A file that
 * can't be added (or doesn't fit) shows a toast.
 *
 * @param {Editor} editor The rich editor
 * @param {File[]} files The images (picked, pasted or dropped)
 * @param {number} [pos] Where to put them (a drop); at the cursor without
 * @returns {Promise<void>} Resolves once all are in
 */
export async function insertImageFiles(editor: Editor, files: File[], pos?: number) {
  if (pos !== undefined) editor.commands.setTextSelection(pos);
  for (const file of files) {
    try {
      const others = extraBlobIds.get(editor)?.() ?? [];
      const src = await addImage(file, blobIdsOf(editor.getMarkdown()), others);
      // At the cursor; after an image that is selected (the one just inserted stays selected,
      // and must not be replaced by the next)
      const node = { type: "image", attrs: { src, alt: "" } };
      const sel = editor.state.selection;
      if (sel instanceof NodeSelection) editor.chain().focus().insertContentAt(sel.to, node).run();
      else editor.chain().focus().insertContent(node).run();
    } catch (e) {
      if (!(e instanceof ImageError)) console.error("[images] couldn't add", e);
      useToastsStore().error(e instanceof ImageError ? e.message : "Couldn't add the image.");
    }
  }
}

/**
 * Where a bubble menu of the editor goes (Tiptap's BubbleMenu places it with Floating UI).
 * It sits inside the editor's scroll area, which cuts off whatever sticks out, so:
 *
 * 1. It flips to the other side when there is no room on its own.
 * 2. It is pushed back inside the scroll area on both axes (over the text, if it must).
 * 3. It is never wider than the scroll area: its content wraps instead.
 *
 * Example: the cursor in a checklist at the editor's left edge. The menu would start left of
 * the edge (it ends at the cursor), so it moves right until it fits.
 *
 * @param {"top" | "top-start" | "top-end"} placement Where it goes when there is room
 * @returns {object} The BubbleMenu's `options`
 */
export const bubbleMenuOptions = (placement: "top" | "top-start" | "top-end") => ({
  placement,
  offset: 6,
  flip: true,
  shift: { padding: 8, crossAxis: true },
  size: {
    padding: 8,
    apply: ({ availableWidth, elements }: { availableWidth: number; elements: { floating: HTMLElement } }) =>
      void (elements.floating.style.maxWidth = `${availableWidth}px`),
  },
});

/**
 * Where a bubble menu for a selected image or embed goes: the picture's or the video's own box.
 * Their nodes fill the editor's width, so the menu would sit in the middle of the editor, away
 * from a narrow image or video.
 *
 * Example: a 400 px wide video at the editor's left: its menu sits above it, centered on it.
 *
 * @param {Editor} editor The rich editor
 * @returns {{ getBoundingClientRect: () => DOMRect } | null} The box, or null without one selected
 */
export function mediaAnchor(editor: Editor) {
  const sel = editor.state.selection;
  if (!(sel instanceof NodeSelection)) return null;
  const node = editor.view.nodeDOM(sel.from) as HTMLElement | null;
  const box = node?.querySelector<HTMLElement>("[data-media-box]");
  return box ? { getBoundingClientRect: () => box.getBoundingClientRect() } : null;
}

const imageFiles = (files: FileList | null | undefined) =>
  Array.from(files ?? []).filter((f) => f.type.startsWith("image/"));

// Pasting or dropping image files adds them (as the toolbar's Image button does)
const ImageDrop = Extension.create({
  name: "imageDrop",
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        props: {
          handlePaste: (_view, event) => {
            const files = imageFiles(event.clipboardData?.files);
            if (!files.length || !editor.isEditable) return false;
            void insertImageFiles(editor, files);
            return true;
          },
          handleDrop: (view, event) => {
            const files = imageFiles(event.dataTransfer?.files);
            if (!files.length || !editor.isEditable) return false;
            event.preventDefault();
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            void insertImageFiles(editor, files, at?.pos);
            return true;
          },
        },
      }),
    ];
  },
});

// The width the user gave an image, kept in its link's fragment (`#width=480`): it stays plain
// Markdown, and browsers ignore a fragment when they load an image
const WIDTH_FRAGMENT = /#width=(\d+)$/;
// An image is never resized below this (px)
const MIN_IMAGE_WIDTH = 48;

/**
 * Splits an image link from the Markdown into its address and the width it is shown at.
 *
 * Example: "fmk:img/0b6f...e2?w=1600&h=1200#width=480" gives the link without "#width=480",
 * and 480.
 *
 * @param {string} href The link, as written in the Markdown
 * @returns {{ src: string, width: number | null }} The address, and the width (null: none set)
 */
export function splitImageWidth(href: string) {
  const m = WIDTH_FRAGMENT.exec(href);
  return m ? { src: href.slice(0, m.index), width: Number(m[1]) } : { src: href, width: null };
}

/**
 * How wide an image shows when the user hasn't resized it: its own width, but never taller
 * than 60% of the screen. Too wide for the editor, it shrinks to fit (`max-w-full`).
 *
 * Example: a 2048 × 1536 photo on a screen 800 px tall shows 640 px wide (480 px tall).
 *
 * @param {number} width The image's width in pixels
 * @param {number} height Its height
 * @returns {string} A CSS width
 */
const defaultWidth = (width: number, height: number) =>
  `min(${width}px, calc(60dvh * ${width / height}))`;

// The resize handles: a grip on the left and right edges (images and embeds keep their shape,
// so only the width changes). The handle is a tall, thin hit area just inside the edge (outside,
// it would be cut off when the box fills the editor's width), with
// a resize cursor; the grip itself is a pill drawn on it (light, with a dark ring and a shadow,
// so it shows on any picture). Shown on hover and while selected or resizing; always on touch,
// where there is no hover. Hidden while the editor is read-only
const HANDLE_CLASS = [
  "z-10 flex w-4 items-center justify-center cursor-ew-resize touch-none pointer-coarse:w-8",
  "before:block before:h-10 before:max-h-[60%] before:w-1.5 before:rounded-full before:bg-base-100",
  "before:shadow-md before:ring-1 before:ring-base-content/50 before:content-['']",
  "pointer-coarse:before:h-14 pointer-coarse:before:w-2",
  "opacity-0 transition-opacity group-hover/media:opacity-100 pointer-coarse:opacity-100",
  "group-[.ProseMirror-selectednode]/media:opacity-100 group-data-[resize-state=true]/media:opacity-100",
  "in-[.ProseMirror[contenteditable=false]]:hidden",
].join(" ");

// The box being resized: an outline on hover, a stronger one while selected or resizing
const OUTLINE_CLASS = [
  "rounded-box transition-shadow group-hover/media:ring-1 group-hover/media:ring-base-content/30",
  "group-[.ProseMirror-selectednode]/media:ring-2 group-[.ProseMirror-selectednode]/media:ring-base-content/70",
  "group-data-[resize-state=true]/media:ring-2 group-data-[resize-state=true]/media:ring-base-content/70",
].join(" ");

/**
 * Makes a node view resizable by its left and right edges (Tiptap's `ResizableNodeView`),
 * keeping its shape: images and YouTube embeds.
 *
 * 1. `box` is what gets resized. Its width comes from the node's `width` attribute (`show`
 *    sets it); its height follows from its content.
 * 2. Dragging a grip changes the width, and shows it ("480 px") above the box.
 * 3. Letting go saves the width in the node (`width`), which `show` gets back.
 * 4. On touch, a resize also ends when the finger lifts (`ResizableNodeView` only listens for
 *    `mouseup`).
 *
 * Example: dragging an image's right grip 100 px to the left saves `width` 100 px smaller.
 *
 * @param {object} args The box, the node and its editor, `getPos`, the smallest width, `show`
 *   (draws the node: called again on every change) and `cleanup` (when the view goes)
 * @returns {ResizableNodeView} The node view
 */
function resizableView(args: {
  box: HTMLElement;
  node: PmNode;
  editor: Editor;
  getPos: () => number | undefined;
  min: number;
  show: (node: PmNode) => void;
  cleanup?: () => void;
}) {
  const { box, node: first, editor, getPos, min, show, cleanup } = args;
  box.classList.add(...OUTLINE_CLASS.split(" "));
  // The width while resizing: DaisyUI's neutral badge (its own contrast pair)
  const label = document.createElement("span");
  label.className =
    "badge badge-neutral badge-sm absolute top-2 left-1/2 z-10 -translate-x-1/2 hidden group-data-[resize-state=true]/media:inline-flex";
  const view = new ResizableNodeView({
    element: box,
    editor,
    node: first,
    getPos,
    onResize: (width) => {
      box.style.height = ""; // the content keeps the shape
      view.wrapper.style.width = ""; // follows the box (an embed's may fill the editor, see show)
      label.textContent = `${Math.round(width)} px`;
    },
    onCommit: (width) => {
      const pos = getPos();
      if (pos === undefined || !editor.isEditable) return;
      editor
        .chain()
        .setNodeSelection(pos)
        .updateAttributes(first.type.name, { width: Math.round(width) })
        .run();
    },
    onUpdate: (node) => {
      if (node.type !== first.type) return false;
      show(node);
      return true;
    },
    options: {
      directions: ["left", "right"],
      min: { width: min },
      preserveAspectRatio: true,
      className: {
        // While resizing (`data-resize-state`): no text selection, and the resize cursor
        container:
          "group/media my-6 max-w-full data-[resize-state=true]:select-none data-[resize-state=true]:cursor-ew-resize",
        wrapper: "min-w-0 max-w-full",
        handle: HANDLE_CLASS,
      },
    },
  });
  view.wrapper.append(label);
  show(first); // after: the box is in its wrapper now
  view.dom.addEventListener(
    "touchstart",
    (e) => {
      if (!(e.target as HTMLElement).dataset.resizeHandle) return;
      const end = () => document.dispatchEvent(new MouseEvent("mouseup"));
      document.addEventListener("touchend", end, { once: true });
    },
    { passive: true },
  );
  const destroy = view.destroy.bind(view);
  view.destroy = () => {
    cleanup?.();
    destroy();
  };
  return view;
}

/**
 * Images: `fmk:img/<id>?w=&h=` links (a knot's own, encrypted) are shown from their
 * decrypted blob (`imageUrl`), keeping their space while they load. While the blob uploads,
 * a progress circle (DaisyUI `radial-progress`) sits over it, fed by the uploads store. Other
 * links (`https://`) show as they are.
 *
 * Images can be resized by grips on their edges (`resizableView`), keeping their shape.
 * The width is saved in the link (`#width=480`, see `splitImageWidth`). Without one, an image
 * shows at its own size, at most the editor's width and 60% of the screen's height.
 */
const KnotImage = Image.extend({
  draggable: true, // reordered by dragging (or the image menu's Move up / down)
  parseMarkdown: (token, helpers) =>
    helpers.createNode("image", {
      ...splitImageWidth(String(token.href ?? "")),
      title: token.title,
      alt: token.text,
    }),
  renderMarkdown: (node) => {
    const { src = "", alt = "", title = "", width } = node.attrs ?? {};
    const href = `${src}${width ? `#width=${Math.round(Number(width))}` : ""}`;
    return title ? `![${alt}](${href} "${title}")` : `![${alt}](${href})`;
  },
  addNodeView() {
    return ({ node: first, getPos, editor }) => {
      // The image and its progress circle. This box is what gets resized
      const box = document.createElement("div");
      box.className = "relative max-w-full";
      box.dataset.mediaBox = ""; // its menu sits above this box (`mediaAnchor`)
      const img = document.createElement("img");
      // Not `prose`'s image (its margins): the node has its own (see resizableView)
      img.className = "not-prose block w-full h-auto rounded-box";
      img.draggable = false;
      const ring = document.createElement("div");
      ring.className =
        "radial-progress absolute inset-0 m-auto bg-base-100/80 text-base-content text-xs hidden";
      ring.setAttribute("role", "progressbar");
      ring.dataset.upload = "";
      box.append(img, ring);

      const uploads = useUploadsStore();
      const scope = effectScope();
      let unwatch: (() => void) | undefined;
      const follow = (id: string) => {
        unwatch?.();
        unwatch = scope.run(() =>
          watch(
            () => uploads.progress.get(id),
            (f) => {
              ring.classList.toggle("hidden", f === undefined);
              const pct = Math.round((f ?? 0) * 100);
              ring.style.setProperty("--value", String(pct));
              ring.setAttribute("aria-valuenow", String(pct));
              ring.textContent = `${pct}%`;
            },
            { immediate: true },
          ),
        );
      };

      let current = first;
      // The image's own size, once known (not `img.width`: that is the size it is shown at)
      let own: [number, number] | null = null;
      const setOwn = (w: number, h: number) => {
        own = [w, h];
        [img.width, img.height] = own; // keeps its space while it loads
      };
      // The width set by the user, or the default for the image's own size
      const fitWidth = () => {
        const width = Number(current.attrs.width) || 0;
        box.style.width = width ? `${width}px` : own ? defaultWidth(...own) : "";
      };
      // Another link (`https://`) has no size up front: known once it loads
      img.addEventListener("load", () => {
        if (img.dataset.blob) return;
        setOwn(img.naturalWidth, img.naturalHeight);
        fitWidth();
      });

      let shownId: string | null = null;
      const show = (node: typeof first) => {
        current = node;
        const src = String(node.attrs.src ?? "");
        img.alt = String(node.attrs.alt ?? "");
        if (node.attrs.title) img.title = String(node.attrs.title);
        const ref = parseImageRef(src);
        if (!ref) {
          if (img.getAttribute("src") !== src) img.src = src;
          fitWidth();
          return;
        }
        if (ref.width && ref.height) setOwn(ref.width, ref.height);
        fitWidth();
        img.dataset.blob = ref.id;
        if (shownId === ref.id) return;
        shownId = ref.id;
        follow(ref.id);
        img.classList.add("bg-base-200");
        imageUrl(ref.id)
          .then((url) => {
            img.src = url;
            img.classList.remove("bg-base-200");
          })
          .catch(() => img.setAttribute("data-missing", "")); // keeps its box; alt says what it was
      };
      return resizableView({
        box,
        node: first,
        editor,
        getPos,
        min: MIN_IMAGE_WIDTH,
        show,
        cleanup: () => scope.stop(),
      });
    };
  },
});

// A YouTube embed is never resized below this (px): the player's controls need the room
const MIN_EMBED_WIDTH = 200;
// A YouTube Short: upright (9:16). Without a width, at most 60% of the screen's height tall
const isShort = (src: string) => /youtube\.com\/shorts\//.test(src);
const SHORT_WIDTH = "calc(60dvh * 9 / 16)";

/**
 * YouTube embeds, resizable like images (`resizableView`), always 16:9.
 *
 * 1. Without a width, an embed fills the editor's width. `width`, `height` and `start` start
 *    empty, so the Markdown stays `:::youtube {src="..."} :::` until it is resized.
 *    A YouTube Short (a `/shorts/` link) is upright instead: 9:16, and without a width at most
 *    60% of the screen's height tall, like images. The shape comes from the link, so the
 *    Markdown doesn't change.
 * 2. A resized embed keeps its width in the Markdown (`width="480"`); the height follows.
 * 3. The player (the iframe) is made as the extension makes it, and only made again when the
 *    video or its start time changes, not when it is resized.
 * 4. A cover lies over the player until the embed is selected: the player would catch every
 *    click, so the embed could never be selected (for its menu, `YoutubeMenu`). The first click
 *    selects it, then the player takes clicks. No cover while the editor is read-only.
 *
 * Example: `:::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ" width="480"} :::`.
 */
const KnotYoutube = Youtube.extend({
  addAttributes() {
    const number = (value: string | null) => Number(value) || null;
    return {
      ...this.parent?.(),
      width: { default: null, parseHTML: (el) => number(el.getAttribute("width")) },
      height: { default: null, parseHTML: (el) => number(el.getAttribute("height")) },
      // No start time: none in the Markdown either (the extension's default, 0, would be written)
      start: { default: null, parseHTML: (el) => number(el.getAttribute("start")) },
    };
  },
  addNodeView() {
    return ({ node: first, getPos, editor }) => {
      const box = document.createElement("div");
      box.className = "relative aspect-video w-full max-w-full overflow-hidden";
      box.dataset.mediaBox = ""; // its menu sits above this box (`mediaAnchor`)
      const cover = document.createElement("div");
      cover.className = [
        "absolute inset-0 cursor-pointer",
        "group-[.ProseMirror-selectednode]/media:hidden in-[.ProseMirror[contenteditable=false]]:hidden",
      ].join(" ");
      cover.title = "Select the video";
      cover.dataset.youtubeCover = "";
      // ProseMirror would put a text cursor next to it: select the embed itself
      cover.addEventListener("mousedown", (e) => {
        const pos = getPos();
        if (pos === undefined || !editor.isEditable) return;
        e.preventDefault();
        editor.chain().focus().setNodeSelection(pos).run();
      });
      let shown = "";
      const show = (node: PmNode) => {
        const width = Number(node.attrs.width) || 0;
        const short = isShort(String(node.attrs.src ?? ""));
        box.classList.toggle("aspect-video", !short);
        box.classList.toggle("aspect-[9/16]", short);
        box.style.width = width ? `${width}px` : short ? SHORT_WIDTH : "";
        // Without a width, a video's box and its wrapper (where the grips are) fill the editor
        if (box.parentElement) box.parentElement.style.width = width || short ? "" : "100%";
        const video = `${node.attrs.src} ${node.attrs.start}`;
        if (video === shown) return;
        shown = video;
        const { dom } = DOMSerializer.renderSpec(document, node.type.spec.toDOM!(node));
        const iframe = (dom as HTMLElement).querySelector("iframe")!;
        // While resizing, the player must not catch the pointer (the drag would stop over it)
        iframe.className =
          "absolute inset-0 size-full group-data-[resize-state=true]/media:pointer-events-none";
        box.replaceChildren(iframe, cover);
      };
      return resizableView({ box, node: first, editor, getPos, min: MIN_EMBED_WIDTH, show });
    };
  },
});

// What the checklist plugin reads from the knot (its toggles) and the device (the fold)
export type ChecklistOptions = {
  sort: () => boolean; // move ticked items below the unticked ones
  group: () => boolean; // fold the ticked items under "N checked items" (only with sort)
  folded: () => boolean; // that fold is closed (per device and knot)
  toggleFold: () => void;
};

// Every task item's ticked state, in document order
const tickedStates = (doc: PmNode) => {
  const out: boolean[] = [];
  doc.descendants((n) => void (n.type.name === "taskItem" && out.push(!!n.attrs.checked)));
  return out;
};

/**
 * Puts every task list of a document in order: unticked items first, then ticked ones
 * (`splitTicked`). Nested lists are put in order too; an item's nested items move with it.
 *
 * 1. Find the task lists, and go through them from the last to the first (a change never
 *    moves the ones before it).
 * 2. For each one out of order, replace its items with the same items in the new order.
 *
 * @param {EditorState} state The editor's state
 * @param {Transaction} tr The transaction to add the changes to
 * @returns {boolean} Whether anything moved
 */
function sortTaskLists(state: EditorState, tr: Transaction) {
  const lists: number[] = [];
  state.doc.descendants((n, pos) => void (n.type.name === "taskList" && lists.push(pos)));
  let moved = false;
  for (const pos of lists.reverse()) {
    const at = tr.mapping.map(pos);
    const list = tr.doc.nodeAt(at);
    if (!list) continue;
    const items: PmNode[] = [];
    list.forEach((item) => void items.push(item));
    const sorted = splitTicked(items, (item) => !!item.attrs.checked);
    if (!sorted) continue;
    tr.replaceWith(at + 1, at + list.nodeSize - 1, Fragment.from(sorted));
    moved = true;
  }
  return moved;
}

// Puts every task list in order now (when "Move checked items down" is turned on)
export function sortAllTaskLists(editor: Editor) {
  const tr = editor.state.tr;
  if (sortTaskLists(editor.state, tr)) editor.view.dispatch(tr);
}

// Re-draws the checklist folds (after a toggle or the fold changed outside the editor)
export const refreshChecklist = (editor: Editor) =>
  editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));

/**
 * Keep's checklist habits (see docs/plans/knot-types.md), when the knot's toggles say so:
 *
 * 1. **Move checked items down**: after a tick or an untick (a task item's ticked state
 *    changed, and no item was added or removed), every task list is put back in order:
 *    the item goes to the top of the ticked ones, or the end of the unticked ones.
 * 2. **Group checked items**: before each list's first ticked item, a line
 *    "N checked items" that opens and closes them. Closed, they are hidden. Only with (1),
 *    so the ticked items are together.
 */
const Checklist = Extension.create<ChecklistOptions>({
  name: "checklist",
  addOptions() {
    return { sort: () => false, group: () => false, folded: () => false, toggleFold: () => {} };
  },
  addProseMirrorPlugins() {
    const opts = this.options;
    return [
      new Plugin({
        appendTransaction: (trs, before, after) => {
          if (!opts.sort() || !trs.some((t) => t.docChanged)) return null;
          const was = tickedStates(before.doc);
          const now = tickedStates(after.doc);
          if (was.length !== now.length || was.every((t, i) => t === now[i])) return null;
          const tr = after.tr;
          return sortTaskLists(after, tr) ? tr : null;
        },
        props: {
          decorations: (state) => {
            if (!opts.sort() || !opts.group()) return null;
            const folded = opts.folded();
            const decos: Decoration[] = [];
            state.doc.descendants((list, pos) => {
              if (list.type.name !== "taskList") return;
              let first = -1;
              let count = 0;
              list.forEach((item, offset) => {
                if (!item.attrs.checked) return;
                const at = pos + 1 + offset;
                if (first < 0) first = at;
                count++;
                if (folded) decos.push(Decoration.node(at, at + item.nodeSize, { class: "hidden" }));
              });
              if (first < 0) return;
              decos.push(
                Decoration.widget(first, () => foldLine(count, folded, opts.toggleFold), {
                  side: -1,
                  key: `fold-${count}-${folded}`,
                }),
              );
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

// The "N checked items" line: a button that opens or closes the ticked items
function foldLine(count: number, folded: boolean, toggle: () => void) {
  const li = document.createElement("li");
  li.className = "list-none my-1";
  li.contentEditable = "false";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-ghost btn-xs text-soft -ml-2";
  button.dataset.checkedFold = folded ? "closed" : "open";
  button.setAttribute("aria-expanded", String(!folded));
  button.textContent = `${folded ? "▸" : "▾"} ${count} checked item${count === 1 ? "" : "s"}`;
  button.addEventListener("mousedown", (e) => e.preventDefault()); // the editor keeps its cursor
  button.addEventListener("click", toggle);
  li.append(button);
  return li;
}

/**
 * Opening or closing a collapsible section leaves the focus where it is. Tiptap's own arrow
 * focuses the editor after the toggle, which pops the on-screen keyboard up on phones: a reader
 * who only wants to look inside gets a keyboard over the text.
 *
 * 1. A press on a section's arrow (`[data-type=details] > button`) is kept from the editor: no
 *    focus, no cursor moved there (`mousedown`, which a tap sends too).
 * 2. Its click is stopped before it reaches the arrow's own handler (it is caught on the way
 *    down, on the editor), and the section is toggled as Tiptap does: its `is-open` class, the
 *    arrow's label, and the event that shows or hides its content.
 *
 * Example: on a phone, tapping ▸ on a closed section shows its content; no keyboard opens.
 */
const QuietDetailsToggle = Extension.create({
  name: "quietDetailsToggle",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        view: (view) => {
          const arrow = (e: Event) =>
            (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-type=details] > button");
          const onPress = (e: Event) => arrow(e) && e.preventDefault();
          const onClick = (e: Event) => {
            const button = arrow(e);
            const details = button?.parentElement;
            if (!button || !details) return;
            e.stopPropagation();
            e.preventDefault();
            const open = details.classList.toggle("is-open");
            button.setAttribute("aria-label", open ? "Collapse details content" : "Expand details content");
            details
              .querySelector(':scope > div > div[data-type="detailsContent"]')
              ?.dispatchEvent(new Event("toggleDetailsContent"));
          };
          view.dom.addEventListener("mousedown", onPress, true);
          view.dom.addEventListener("click", onClick, true);
          return {
            destroy: () => {
              view.dom.removeEventListener("mousedown", onPress, true);
              view.dom.removeEventListener("click", onClick, true);
            },
          };
        },
      }),
    ];
  },
});

/**
 * The rich editor's extensions. Each one saves itself as Markdown (`@tiptap/markdown`),
 * so whatever the editor shows survives a save. Features Markdown can't hold are left
 * out: table cells can't be merged or resized.
 *
 * Plain Tiptap has no styles of its own: the editor gets `prose` (Tailwind Typography),
 * and the classes below lay out what `prose` doesn't know.
 *
 * @param {Partial<ChecklistOptions>} [checklist] The knot's checklist toggles and fold
 * @returns {Extensions} The extensions, for `useEditor`
 */
export function editorExtensions(checklist?: Partial<ChecklistOptions>): Extensions {
  return [
    // Its code block and line break are replaced by the ones below
    StarterKit.configure({ codeBlock: false, hardBreak: false, link: { openOnClick: false } }),
    // A single newline is a line break, both ways (see `Markdown` below). Written as a plain
    // newline, not Markdown's "  \n", so the text stays easy to edit in Plain mode
    HardBreak.extend({ renderMarkdown: () => "\n" }),
    CodeBlockLowlight.configure({ lowlight: createLowlight(common) }),
    // Checkbox and text on one line
    TaskList.configure({ HTMLAttributes: { class: "list-none pl-0" } }),
    TaskItem.configure({
      nested: true,
      HTMLAttributes: { class: "flex items-start gap-2 pl-0 [&>div]:flex-1 [&>div]:min-w-0 [&>div>p]:my-0" },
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
    KnotImage,
    ImageDrop,
    Checklist.configure(checklist ?? {}),
    Highlight,
    Mathematics,
    // The toggle is an empty button: ▸ closed, ▾ open (Tiptap adds `is-open`). The arrow alone was
    // 7 px wide, next to editable text, so taps on phones landed in the text (a cursor, and the
    // keyboard). It is a button-sized target instead: 24 px wide with a mouse, 28 × 28 px on touch,
    // pulled left so the text hardly moves
    Details.configure({
      HTMLAttributes: {
        class: [
          "flex gap-2 rounded-box border border-base-300 px-3 py-1 [&>div]:flex-1",
          "[&>button]:flex [&>button]:h-7 [&>button]:w-6 [&>button]:shrink-0 [&>button]:items-center [&>button]:justify-center",
          "[&>button]:-ml-1 [&>button]:cursor-pointer [&>button]:self-start [&>button]:rounded-field [&>button]:hover:bg-base-content/10",
          // Touch: as tall as the first line (28 px), so the arrow stays level
          "pointer-coarse:gap-1 pointer-coarse:[&>button]:-ml-1.5 pointer-coarse:[&>button]:size-7",
          "[&>button]:before:content-['▸'] [&.is-open>button]:before:content-['▾']",
        ].join(" "),
      },
    }),
    DetailsSummary.configure({ HTMLAttributes: { class: "font-semibold list-none" } }),
    DetailsContent,
    QuietDetailsToggle,
    // Pasting a YouTube link embeds it. No cookies; YouTube still sees which video is opened
    KnotYoutube.configure({ nocookie: true }),
    // Smart quotes, dashes and arrows
    Typography,
    Placeholder.configure({ placeholder: "Start typing..." }),
    // `breaks`: a single newline in a paragraph is a line break, not a space. Plain text like
    // "Milk\nEggs" keeps its two lines after an edit in Rich
    Markdown.configure({ markedOptions: { breaks: true } }),
  ];
}
