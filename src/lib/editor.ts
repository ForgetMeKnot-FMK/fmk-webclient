import { splitTicked } from "@/lib/checklist";
import { ImageError } from "@/lib/images";
import { addImage, blobIdsOf, extraBlobIds, imageUrl, parseImageRef } from "@/lib/knotImages";
import { useToastsStore } from "@/stores/toasts";
import { useUploadsStore } from "@/stores/uploads";
import { Extension, ResizableNodeView, type Editor, type Extensions } from "@tiptap/core";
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
import { DOMSerializer, Fragment, type Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { StarterKit } from "@tiptap/starter-kit";
import "highlight.js/styles/github-dark.css";
import "katex/dist/katex.min.css";
import { common, createLowlight } from "lowlight";
import { effectScope, watch } from "vue";

/**
 **************************************************************************************************
 ************************************ Knot Editor Utilities ***************************************
 **************************************************************************************************
 */

/**
 * Inserts images into the rich editor.
 *
 * Steps:
 * + For each image we do the following in sequence:
 *    - Pre-process the image (scale the dimensions, sanitize any SVGs, re-encode to WebP/JPEG)
 *    - Check it against the knot's quota to see it can be added. If so, we proceed.
 *    - Encrypt it
 *    - Queue for upload (see `addImage`)
 *    - Render the image in the DOM
 *
 * Even if at least one file fails to be added, we show a toast.
 *
 * @param {Editor} editor The rich editor
 * @param {File[]} files The images (from user input)
 * @param {number} [pos] The position to put the image in.
 *                       If not defined, we put it at the position of the cursor.
 * @returns {Promise<void>} Resolves once completed
 */
export async function insertImageFiles(editor: Editor, files: File[], pos?: number) {
  if (pos !== undefined) editor.commands.setTextSelection(pos);
  for (const file of files) {
    try {
      const others = extraBlobIds.get(editor)?.() ?? [];
      const src = await addImage(file, blobIdsOf(editor.getMarkdown()), others);
      /**
       * Cursor is placed after the image that is selected.
       * When an image is added, it stays selected, and the next image insertion
       * must not replace it.
       */
      const node = { type: "image", attrs: { src, alt: "" } };
      const sel = editor.state.selection;
      if (sel instanceof NodeSelection) {
        editor.chain().focus().insertContentAt(sel.to, node).run();
      } else editor.chain().focus().insertContent(node).run();
    } catch (e) {
      if (!(e instanceof ImageError)) console.error("[images] couldn't add", e);
      useToastsStore().error(e instanceof ImageError ? e.message : "Couldn't add the image.");
    }
  }
}

/**
 * Get the bubble menu options for the rich editor.
 *
 * The bubble menu refers to the TipTap BubbleMenu that has a floating UI. It is used to show
 * quick actions that can be taken at the current position of the cursor. For example, this menu
 * shows up when we put the cursor on a checklist.
 *
 * It is contained inside the editor's scroll area, which has its overflow hidden, so we:
 *
 * 1. Flip it to the other side when there is no room.
 * 2. Push it back inside the scroll area on both axes (over the text, if it must).
 * 3. Wrap its content, so that it is never wider than the scroll area.
 *
 * Example case:
 *
 * 1. The cursor is placed in a checklist at the editor's left edge.
 * 2. The menu would start left of the edge (since it ends at the cursor)
 * 3. Since there is no room for it in the current placement, it is moved right until it can fit.
 *
 * @param {"top" | "top-start" | "top-end"} placement Where it should go (when there is room)
 * @returns {object} The TipTap BubbleMenu's `options`
 */
export const bubbleMenuOptions = (placement: "top" | "top-start" | "top-end"): object => ({
  placement,
  offset: 6,
  flip: true,
  shift: { padding: 8, crossAxis: true },
  size: {
    padding: 8,
    apply: ({
      availableWidth,
      elements,
    }: {
      availableWidth: number;
      elements: { floating: HTMLElement };
    }) => void (elements.floating.style.maxWidth = `${availableWidth}px`),
  },
});

/**
 * Gets the bubble menu anchor position for a selected image or an embed.
 *
 * For a selected image or embed, we use the picture's or the video's container as the anchor.
 * The container fills the editor's width, so a bubble menu using it as its anchor position
 * would sit in the middle of the editor.
 *
 * Example:
 *
 * When a 400 px wide video at the editor's left side, with some blank space to its right,
 * the bubble menu for it will be positioned above it, centered on the video. This centering
 * will not include the blank space on the video's right.
 *
 * @param {Editor} editor The rich editor
 * @returns {{ getBoundingClientRect: () => DOMRect } | null} The box (`null` if not selected)
 */
export function mediaAnchor(editor: Editor): { getBoundingClientRect: () => DOMRect } | null {
  const sel = editor.state.selection;
  if (!(sel instanceof NodeSelection)) return null;
  const node = editor.view.nodeDOM(sel.from) as HTMLElement | null;
  const box = node?.querySelector<HTMLElement>("[data-media-box]");
  return box ? { getBoundingClientRect: () => box.getBoundingClientRect() } : null;
}

const imageFiles = (files: FileList | null | undefined) =>
  Array.from(files ?? []).filter((f) => f.type.startsWith("image/"));

/**
 * Pasting or dropping image files into the rich editor will add them using `insertImage`.
 */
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

/**
 * The width of an image that has its size adjusted by the user inside the editor.
 *
 * Example: `#width=480` on an image in the markdown will represent the adjusted width.
 */
const WIDTH_FRAGMENT = /#width=(\d+)$/;

/**
 * The minimum width of an image.
 *
 * The user cannot resize an image below this width inside the rich editor.
 */
const MIN_IMAGE_WIDTH = 48;

/**
 * Extracts the URL and width from an image link in the markdown.
 *
 * Example:
 *
 * "fmk:img/0b6f...e2?w=1600&h=1200#width=480"
 *
 * Will give us the following:
 *
 * + URL:   "fmk:img/0b6f...e2?w=1600&h=1200"
 * + Width: `480` (px)
 *
 * Note: In the example, there are two mentions of width, one using `w`, the other using
 * `#width`. The former is the image's actual width, passed in URL search parameter format.
 * This is for reserving space in the markdown for images before they have been fully rendered.
 * The latter is the adjusted size in the editor, e.g. when users adjust the width of the
 * image manually in the editor by dragging the corners.
 *
 * @param {string} href The complete image link in the Markdown
 * @returns {{ src: string, width: number | null }} The image's URL, and its adjusted width.
 *                                                  `null` if it was not set/adjusted.
 */
export function splitImageWidth(href: string): { src: string; width: number | null } {
  const m = WIDTH_FRAGMENT.exec(href);
  return m ? { src: href.slice(0, m.index), width: Number(m[1]) } : { src: href, width: null };
}

/**
 * Returns what width (CSS) we should render an image with, if the user has not resized it.
 *
 * We use the image's actual width, but limit its height to be at most 60% of the viewport
 * height when the user has not yet resized it. If the image is too wide, we shrink it to
 * fit the maximum available width on the viewport.
 *
 * In essence, we apply a maximum of `60dvh` on the height, and `max-w-full` on the width.
 *
 * Example:
 *
 * For a 2048 × 1536 image, if the screen is 800 px tall,
 * we render it 640 px wide (and 480 px tall).
 *
 * @param {number} width The image's width in pixels
 * @param {number} height Its height
 * @returns {string} A CSS width
 */
const defaultWidth = (width: number, height: number): string =>
  `min(${width}px, calc(60dvh * ${width / height}))`;

/**
 * CSS classes for the resize handles.
 *
 * Some notable styling details:
 *
 * + A thin hit area just outside the `box`'s left and right edges
 * + Fit the container to be within the editor's width
 * + Set the z-index so that the embed's iframe does not hijack the handles' pointer events
 * + Prevent scrolling the page when dragging the handles
 * + A distinct color and shadow to make it more visible across varying embed colors
 * + Show the handles on hover, selection, and resize
 * + Hidden when the editor is in read-only
 */
const HANDLE_CLASS = [
  "z-10 flex w-4 items-center justify-center cursor-ew-resize touch-none pointer-coarse:w-8",
  "before:block before:h-10 before:max-h-[60%] before:w-1.5 before:rounded-full",
  "before:bg-base-100 before:shadow-md before:ring-1 before:ring-base-content/50",
  "before:content-[''] pointer-coarse:before:h-14 pointer-coarse:before:w-2",
  "opacity-0 transition-opacity group-hover/media:opacity-100 pointer-coarse:opacity-100",
  "group-[.ProseMirror-selectednode]/media:opacity-100",
  "group-data-[resize-state=true]/media:opacity-100",
  "in-[.ProseMirror[contenteditable=false]]:hidden",
].join(" ");

/**
 * CSS classes for the box that is being resized.
 *
 * Styling details:
 * + Outline on hover
 * + Stronger outline while selected or being resized
 */
const OUTLINE_CLASS = [
  "rounded-box transition-shadow group-hover/media:ring-1",
  "group-hover/media:ring-base-content/30",
  "group-[.ProseMirror-selectednode]/media:ring-2",
  "group-[.ProseMirror-selectednode]/media:ring-base-content/70",
  "group-data-[resize-state=true]/media:ring-2",
  "group-data-[resize-state=true]/media:ring-base-content/70",
].join(" ");

/**
 * Makes a node view resizable by its left and right edges (Tiptap's `ResizableNodeView`),
 * keeping its shape: images and YouTube embeds.
 *
 * Makes images and embeds resizable using handles on its left and right edges.
 *
 * Notes:
 * 1. We resize the `box`. The box width is the node's `width`,
 *    and the height is derived from the content.
 * 2. If we keep dragging the grip handles and adjust the width,
 *    the width is displayed above the box.
 * 3. When we let go of the grip handles, the width is saved as
 *    the ProseMirror node's width (`width`).
 * 4. This also works the same way for touch-input devices
 *    (uses a `mouseup` event for the "release grip handle").
 *
 * @param {object} args The `box`, the ProseMirror `node` and `editor`,
 *                 `getPos` (position getter), `min` (the smallest width),
 *                 `show` (renders the node, also called on updates),
 *                 and `cleanup` (for housekeeping)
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
}): ResizableNodeView {
  const { box, node: first, editor, getPos, min, show, cleanup } = args;
  box.classList.add(...OUTLINE_CLASS.split(" "));

  const label = document.createElement("span");
  label.className = [
    "badge badge-neutral badge-sm absolute top-2 left-1/2 z-10 -translate-x-1/2 hidden",
    "group-data-[resize-state=true]/media:inline-flex",
  ].join(" ");

  const view = new ResizableNodeView({
    element: box,
    editor,
    node: first,
    getPos,
    onResize: (width) => {
      /* Auto-derive from the content */
      box.style.height = "";
      /* Follow box styling */
      view.wrapper.style.width = "";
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
        /* CSS Styles for the "while resizing" state */
        container: [
          "group/media my-6 max-w-full data-[resize-state=true]:select-none",
          "data-[resize-state=true]:cursor-ew-resize",
        ].join(" "),
        wrapper: "min-w-0 max-w-full",
        handle: HANDLE_CLASS,
      },
    },
  });
  view.wrapper.append(label);

  /* Render the box within the wrapper */
  show(first);

  view.dom.addEventListener(
    "touchstart",
    (e) => {
      if (!(e.target as HTMLElement).dataset.resizeHandle) return;
      const end = () => {
        document.removeEventListener("touchend", end);
        document.removeEventListener("touchcancel", end);
        document.dispatchEvent(new MouseEvent("mouseup"));
      };
      document.addEventListener("touchend", end);
      document.addEventListener("touchcancel", end);
    },
    { capture: true, passive: true },
  );
  const destroy = view.destroy.bind(view);
  view.destroy = () => {
    cleanup?.();
    destroy();
  };
  return view;
}

/**
 **************************************************************************************************
 ************************************** Embedded Knot Images **************************************
 **************************************************************************************************
 *
 * Images in knots are represented using links using the form:
 *
 * `fmk:img/<BLOB_ID>?w=<IMAGE_WIDTH>&h=<IMAGE_HEIGHT>`
 *
 * This image is rendered from the decrypted blob (see `imageUrl`). More on how the image data
 * layer works can be found in `lib/images` and `lib/knotImages`.Here, we deal with the rendering
 * aspects of the knot images, specifically, how it is dealt with in the rich editor.
 *
 * When a blob is being uploaded, a radial progress circle is used to represent the upload
 * progress overlayed on the image. The progress is set by the uploads store.
 *
 * Images rendered here are resizable using the grip handles on their edges (see `resizableView`).
 * The updated width is saved on the link string, with an added `#width` (see `splitImageWidth`).
 *
 * Example:
 *
 * `fmk:img/<BLOB_ID>?w=<IMAGE_WIDTH>&h=<IMAGE_HEIGHT>#width=<RESIZED_WIDTH>`
 *
 * If this resized width is not set on a link (i.e. the image has not been resized by the user),
 * the actual dimensions of the image is used (`w` and `h` values), with the max-width set to
 * being the editor's width, and the max-height set to being 60% of the viewport height.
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
      /**
       * The box contains the image and the progress circle.
       * This is the element we would resize when dragging the resize handles.
       */
      const box = document.createElement("div");
      box.className = "relative max-w-full";
      /* The menu is positioned above this box (see `mediaAnchor`) */
      box.dataset.mediaBox = "";
      const img = document.createElement("img");
      /* The image should not inherit Tailwind's `prose` styles */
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
      /* The image's actual size (not the `img.width` value, which is the rendered size) */
      let actual: [number, number] | null = null;
      const setActual = (w: number, h: number) => {
        actual = [w, h];
        /* Allocate the space needed for the rendered image, before it is fully loaded */
        [img.width, img.height] = actual;
      };

      /* Width set by the user (defaults to the actual size of the image) */
      const fitWidth = () => {
        const width = Number(current.attrs.width) || 0;
        box.style.width = width ? `${width}px` : actual ? defaultWidth(...actual) : "";
      };

      /**
       * If an image is rendered from a regular link (`https://`), it will not have
       * any size info on the link itself, so we need to wait for it to load, then use its size.
       */
      img.addEventListener("load", () => {
        if (img.dataset.blob) return;
        setActual(img.naturalWidth, img.naturalHeight);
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
        if (ref.width && ref.height) setActual(ref.width, ref.height);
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
          .catch(() => {
            /**
             * In case we couldn't render the image, we keep the `box`,
             * then put an error message in the `alt` text
             */
            img.setAttribute("data-missing", "");
          });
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

/**
 * The minimum allowed width (px) for a YouTube embed.
 *
 * We cannot go lower than 200px, as it's required by the player's controls.
 */
const MIN_EMBED_WIDTH = 200;

/**
 * Whether a YouTube link is a short.
 *
 * Checks the URL pattern using a regex.
 */
const isShort = (src: string) => /youtube\.com\/shorts\//.test(src);

/**
 * The default height of a YouTube short's embed.
 *
 * Without a provided/resized width, we adjust the width so that it uses
 * at most 60% of the viewport height.
 *
 * The width-derivation assumes a 9:16 aspect ratio.
 */
const SHORT_WIDTH = "calc(60dvh * 9 / 16)";

/**
 **************************************************************************************************
 ************************************ Embedded YouTube Videos *************************************
 **************************************************************************************************
 *
 * YouTube videos can be embedded in the rich editor using the following format in markdown:
 *
 * `:::youtube {src="<VIDEO_URL>"} :::`
 *
 * When we resize the embed using the handles, the resized width is included in the link as:
 *
 * `:::youtube {src="<VIDEO_URL>" width="<RESIZED_WIDTH>"} :::`
 *
 * Unless manually resized, this value is not included in the link, and thus, the width is chosen
 * so that it fills the editor's width. If its a "short", we calculate the width so that the
 * height is at most 60% of the viewport height.
 *
 * The resulting player is an `iframe`, which is not recreated when the embed is resized. But
 * it is necessary to be recreated when the video or its start-time changes.
 *
 * Notes:
 * + Here, we extend TipTap's YouTube embed extension to fit our needs.
 * + Clicking on a YT video embed will first select the embed. Any subsequent clicks will be
 *   received by the video player.
 * + We display a thumnail on the video embed, before playback is started,like how embedded
 *   YT videos work on other sites.
 */
const KnotYoutube = Youtube.extend({
  addAttributes() {
    const number = (value: string | null) => Number(value) || null;
    return {
      ...this.parent?.(),
      width: { default: null, parseHTML: (el) => number(el.getAttribute("width")) },
      height: { default: null, parseHTML: (el) => number(el.getAttribute("height")) },
      /* No start time included in the YT link, use 0 as the default */
      start: { default: null, parseHTML: (el) => number(el.getAttribute("start")) },
    };
  },
  addNodeView() {
    return ({ node: first, getPos, editor }) => {
      const box = document.createElement("div");
      box.className = "relative aspect-video w-full max-w-full overflow-hidden";

      /* The menu placed above the `box` (see `mediaAnchor`) */
      box.dataset.mediaBox = "";

      /* Here, cover means the video thumbnail */
      const cover = document.createElement("div");

      cover.className = [
        "absolute inset-0 cursor-pointer",
        "group-[.ProseMirror-selectednode]/media:hidden",
        "in-[.ProseMirror[contenteditable=false]]:hidden",
      ].join(" ");

      cover.title = "Select the video";
      cover.dataset.youtubeCover = "";

      /**
       * By default, ProseMirror would place a text cursor next to the embed if we tried
       * selecting it. We need to explicitly select the embed itself when we click it.
       */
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

        /* If a width was not specified, the `box` takes up the full width of the editor */
        if (box.parentElement) box.parentElement.style.width = width || short ? "" : "100%";
        const video = `${node.attrs.src} ${node.attrs.start}`;
        if (video === shown) return;
        shown = video;
        const { dom } = DOMSerializer.renderSpec(document, node.type.spec.toDOM!(node));
        const iframe = (dom as HTMLElement).querySelector("iframe")!;

        /**
         * When resizing, by default, the player would take control of the cursor.
         * This causes issues with our dragging.
         * So we prevent the player from taking our cursor.
         */
        iframe.className =
          "absolute inset-0 size-full group-data-[resize-state=true]/media:pointer-events-none";

        box.replaceChildren(iframe, cover);
      };
      return resizableView({ box, node: first, editor, getPos, min: MIN_EMBED_WIDTH, show });
    };
  },
});

/**
 * Checklist plugin options needed to render a checklist in a knot.
 *
 * Contains:
 * + `sort`:        Whether to auto-move ticked items below unticked ones
 * + `group`:       Whether to fold "checked" items under "N checked items" as a group
 *                  (needs `sort` to be enabled to work)
 * + `folded`:      Whether the folds are closed (per-device and per-knot)
 * + `toggleFold`:  Function to toggle the fold state in the editor (see `toggleFolded`)
 */
export type ChecklistOptions = {
  sort: () => boolean;
  group: () => boolean;
  folded: () => boolean;
  toggleFold: () => void;
};

/**
 * Returns all the task items' "checked" states, maintaining document order.
 *
 * @param {PmNode} doc A ProseMirror Node representing the rich editor's document
 * @returns {boolean[]} Checked states for the task items in document order, `true` for
 *                      a checked item, `false` for each unchecked one.
 */
const tickedStates = (doc: PmNode): boolean[] => {
  const out: boolean[] = [];
  doc.descendants((n) => void (n.type.name === "taskItem" && out.push(!!n.attrs.checked)));
  return out;
};

/**
 * Sort each of the task lists on a document to have the unchecked items first, then
 * the checked ones (see `splitTicked`). Nested lists are also put in order, i.e. if
 * an item moves during a sort, its nested items will move with it.
 *
 * Steps:
 * 1. Find the task lists
 * 2. Go through them from the last to the first (so that any content change does not
 *    modify the contents below it).
 * 3. For each list that has items out of order, sort the list (we replace the items
 *    to be in sorted order).
 *
 * @param {EditorState} state The editor's state
 * @param {Transaction} tr The transaction to add the changes to
 * @returns {boolean} Whether anything has moved
 */
function sortTaskLists(state: EditorState, tr: Transaction): boolean {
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

/**
 * Sort all task lists in the current rich editor immediately.
 *
 * To have the sort working, we need to have "Move checked items down" enabled.
 *
 * @param {Editor} editor The rich text editor instance
 */
export function sortAllTaskLists(editor: Editor) {
  const tr = editor.state.tr;
  if (sortTaskLists(editor.state, tr)) editor.view.dispatch(tr);
}

/**
 * Re-renders the checklist folds (after a fold toggle was used,
 * or when the fold setting has changed outside the editor).
 *
 * @param {Editor} editor The rich text editor instance
 */
export const refreshChecklist = (editor: Editor) => {
  editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
};

/**
 * Knot toggles and the checklist options.
 *
 * Toggles used:
 *
 * 1. The "Move checked items down" toggle is used to tell the editor to automatically move
 *    the checked items in a checklist below unchecked items.
 *
 * 2. The "Group checked items" toggle is used to tell the editor to group checked items under
 *    one foldable section, under the label "N checked items".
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
                if (folded)
                  decos.push(Decoration.node(at, at + item.nodeSize, { class: "hidden" }));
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

/**
 * Creates the "N checked items" DOM element.
 *
 * This element is a button inside a list element.
 * It acts as a fold/collapse toggle.
 *
 * @param {number} count The number of "checked" items it contains
 * @param {boolean} folded Whether the list is folded (collapsed)
 * @param {() => void} toggle Toggles the fold state
 * @returns
 */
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
  button.addEventListener("mousedown", (e) => e.preventDefault());
  button.addEventListener("click", toggle);
  li.append(button);
  return li;
}

/**
 * By default, clicking on any collapsible section in TipTaps's editor moves focus into
 * the editor. This opens up the on-screen keyboard on touch-input devices. We do not want
 * this, as one may just want to read through any collapsed sections in a knot without the
 * intent of making writes. In such a case, the expected behavior would be not to move focus,
 * or the cursor into the editor and not to open up the on-screen keyboard.
 *
 * To do this, we leave the focus as-is, i.e. when we click on any collapsible section, it
 * should make no change to the focus or the current cursor.
 *
 * Steps:
 * 1. We capture any clicks/taps made on a section's collapsible arrow.
 *    The selector of this arrow toggle is `[data-type=details] > button`.
 * 2. We stop the propagation of such events and manually toggle the collapsible section.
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
            button.setAttribute(
              "aria-label",
              open ? "Collapse details content" : "Expand details content",
            );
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
 * Extensions for the rich text editor.
 *
 * All extensions will save their corresponding content as (TipTap's) Markdown.
 *
 * TipTap will not apply styling. We rely on Tailwind Typography (`prose` class) for
 * rendering the Markdown text. Classes mentioned here are for rendering the things
 * `prose` cannot do by default.
 *
 * @param {Partial<ChecklistOptions>} [checklist] The knot's checklist options
 * @returns {Extensions} The extensions, for `useEditor`
 */
export function editorExtensions(checklist?: Partial<ChecklistOptions>): Extensions {
  return [
    /* We replace the code blocks and line breaks in the starter kit with our own */
    StarterKit.configure({ codeBlock: false, hardBreak: false, link: { openOnClick: false } }),
    /**
     * We treat a single newline as a line break.
     * This is written as a plain newline, not Markdown's ` \n`.
     * This is to make the text easier to edit in Plain mode.
     * Parity (between the rich and plain editors) breaks otherwise.
     */
    HardBreak.extend({ renderMarkdown: () => "\n" }),
    CodeBlockLowlight.configure({ lowlight: createLowlight(common) }),
    /* Renders the checkbox and the text on a checklist's item in the same line */
    TaskList.configure({ HTMLAttributes: { class: "list-none pl-0" } }),
    TaskItem.configure({
      nested: true,
      HTMLAttributes: {
        class: "flex items-start gap-2 pl-0 [&>div]:flex-1 [&>div]:min-w-0 [&>div>p]:my-0",
      },
    }),

    /* We use DaisyUI's table for Markdown tables, not the one we get on `prose` */
    TableKit.configure({
      table: {
        resizable: false,
        /**
         * By default, DaisyUI's tables have lines between rows.
         * We add lines between table columns as well.
         */
        HTMLAttributes: {
          class: [
            "not-prose table table-sm w-auto my-4 border-(length:--border)",
            "border-base-300 [&_:is(th,td)+:is(th,td)]:border-l-(length:--border)",
            "[&_:is(th,td)]:border-base-300",
          ].join(" "),
        },
      },
    }),
    KnotImage,
    ImageDrop,
    Checklist.configure(checklist ?? {}),
    Highlight,
    Mathematics,

    /**
     * A `details` block, i.e. a collapsible section has a collapse (fold) toggle, which is
     * an empty button. We style the toggle "arrow" to be more accessible, by making it bigger,
     * i.e. 28x28px on touch-input devices and 24x24px on non-touch devices.
     */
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

    /**
     * YouTube links turn into embeds on paste.
     *
     * Uses the no-cookies version of the iframe embed.
     *
     * See: https://swarmify.com/blog/what-is-youtube-nocookie/
     */
    KnotYoutube.configure({ nocookie: true }),

    /**
     * For smart quotes (“...”, as opposed to "..."),
     * arrows (`-` followed by a `>` will become an arrow, `→`), and other things.
     */
    Typography,

    /* Placeholder text for new blank knots */
    Placeholder.configure({ placeholder: "Start typing..." }),

    /**
     * Treat a single newline in a paragraph as a line break, not as a space.
     *
     * If we have plain editor text, like `Milk\nEggs`,
     * its converted into two lines after an edit in the rich editor.
     */
    Markdown.configure({ markedOptions: { breaks: true } }),
  ];
}
