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
import { Extension, type Editor, type Extensions } from "@tiptap/core";
import { NodeSelection, Plugin, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Fragment, type Node as PmNode } from "@tiptap/pm/model";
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

/**
 * Images: `fmk:img/<id>?w=&h=` links (a knot's own, encrypted) are shown from their
 * decrypted blob (`imageUrl`), at their size, keeping the space while they load. While the
 * blob uploads, a progress circle (DaisyUI `radial-progress`) sits over it, fed by the
 * uploads store. Other links (`https://`) show as they are. The Markdown keeps the link.
 */
const KnotImage = Image.extend({
  draggable: true, // reordered by dragging (or the image menu's Move up / down)
  addNodeView() {
    return ({ node: first }) => {
      const dom = document.createElement("div");
      dom.className = "relative w-fit max-w-full";
      const img = document.createElement("img");
      const ring = document.createElement("div");
      ring.className =
        "radial-progress absolute inset-0 m-auto bg-base-100/80 text-primary text-xs hidden";
      ring.setAttribute("role", "progressbar");
      ring.dataset.upload = "";
      dom.append(img, ring);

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

      let shownId: string | null = null;
      const show = (node: typeof first) => {
        const src = String(node.attrs.src ?? "");
        img.alt = String(node.attrs.alt ?? "");
        if (node.attrs.title) img.title = String(node.attrs.title);
        const ref = parseImageRef(src);
        if (!ref) {
          img.src = src;
          return;
        }
        if (ref.width && ref.height) [img.width, img.height] = [ref.width, ref.height];
        img.dataset.blob = ref.id;
        if (shownId !== ref.id) {
          shownId = ref.id;
          follow(ref.id);
        }
        img.classList.add("bg-base-200");
        imageUrl(ref.id)
          .then((url) => {
            img.src = url;
            img.classList.remove("bg-base-200");
          })
          .catch(() => img.setAttribute("data-missing", "")); // keeps its box; alt says what it was
      };
      show(first);
      return {
        dom,
        update: (node) => {
          if (node.type !== first.type) return false;
          show(node);
          return true;
        },
        destroy: () => scope.stop(),
      };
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
  button.className = "btn btn-ghost btn-xs text-base-content/60 -ml-2";
  button.dataset.checkedFold = folded ? "closed" : "open";
  button.setAttribute("aria-expanded", String(!folded));
  button.textContent = `${folded ? "▸" : "▾"} ${count} checked item${count === 1 ? "" : "s"}`;
  button.addEventListener("mousedown", (e) => e.preventDefault()); // the editor keeps its cursor
  button.addEventListener("click", toggle);
  li.append(button);
  return li;
}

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
    KnotImage,
    ImageDrop,
    Checklist.configure(checklist ?? {}),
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
    // `breaks`: a single newline in a paragraph is a line break, not a space. Plain text like
    // "Milk\nEggs" keeps its two lines after an edit in Rich
    Markdown.configure({ markedOptions: { breaks: true } }),
  ];
}
