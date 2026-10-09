<script setup lang="ts">
import RichEditor from "@/components/RichEditor.vue";
import { useAutosave, type AutosaveInitial } from "@/composables/useAutosave";
import { useKnotLock } from "@/composables/useKnotLock";
import { useKnotMarkdown } from "@/composables/useKnotMarkdown";
import { markTitle, metaOf, titleOf } from "@/lib/FMK/crypto";
import { extraBlobIds } from "@/lib/knotImages";
import { useKnotsStore } from "@/stores/knots";
import { useToastsStore } from "@/stores/toasts";
import { isLocalId, useOutboxStore } from "@/stores/outbox";
import { editorExtensions, insertImageFiles, refreshChecklist } from "@/lib/editor";
import { useSettingsStore } from "@/stores/settings";
import { useEditor } from "@tiptap/vue-3";
import { useMediaQuery, useTimeoutFn } from "@vueuse/core";
import { Pane, Splitpanes } from "splitpanes";
import "splitpanes/dist/splitpanes.css";
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  ref,
  useTemplateRef,
  watch,
} from "vue";
import { onBeforeRouteLeave, useRouter } from "vue-router";

// Loaded when the Preview is first shown
const EditorVisualizer = defineAsyncComponent(() => import("@/components/EditorVisualizer.vue"));

// initial is set when opening an existing knot; omitted for a new one. start: how a new knot
// starts (a checklist, with images picked from the new-knot menu, or with a share)
const props = defineProps<{
  initialMarkdown: string;
  initial?: AutosaveInitial;
  start?:
    | { type: "checklist" }
    | { type: "image"; files: File[] }
    | { type: "shared"; markdown: string; files: File[] };
}>();
// A new knot got its id from the first save; `reload`: open the knot again, as the server has it
const emit = defineEmits<{ created: [id: string]; reload: [] }>();

const knots = useKnotsStore();
const toasts = useToastsStore();

// Destroyed with this component (useEditor does it). The checklist plugin reads the knot's
// toggles and this device's fold (functions: they are read when needed)
const settings = useSettingsStore();
const foldKey = () => doc.value?.id ?? "new";
const editor = useEditor({
  extensions: editorExtensions({
    sort: () => meta.value.sortChecked,
    group: () => meta.value.groupChecked,
    folded: () => settings.isFolded(foldKey()),
    toggleFold: () => settings.toggleFolded(foldKey()),
  }),
  content: props.initialMarkdown,
  contentType: "markdown",
  // A new checklist starts as an empty task list, before the editor counts as ready (so the
  // empty list counts as saved: nothing is saved until something is typed)
  onCreate: ({ editor: e }) => {
    if (props.start?.type === "checklist") e.chain().focus().toggleTaskList().run();
  },
  // Without `prose`'s loose list item gaps, and the quote marks it adds around blockquotes
  editorProps: {
    attributes: {
      class:
        "prose max-w-none min-h-full py-2 focus:outline-none [&_li>p]:my-0 [&_blockquote_p]:before:content-none [&_blockquote_p]:after:content-none",
    },
  },
});

const showPreview = ref(false);

const editorPane = useTemplateRef("editorPane");
// The Markdown as written (Plain mode's text is kept as typed): what autosave saves
const { markdown, write: writePlain, flush: flushPlain } = useKnotMarkdown(
  editor,
  props.initialMarkdown,
);
// One tab edits a knot at a time: this one may, or another tab does (read-only here)
const knotId = ref(props.initial?.doc.id);
const lock = useKnotLock(knotId, async () => {
  await process();
  await idle();
});
const {
  status,
  meta,
  doc,
  savedTitle,
  process,
  idle,
  dirty,
  conflict,
  keepMine,
  adoptMeta,
  cover,
} = useAutosave(markdown, () => editorPane.value?.$el, props.initial, lock.editable);
// Saving from outside the editor (an app update reloads the page after it)
const saveHere = async () => {
  await process();
  await idle();
};
knots.setOpenSave(saveHere);
onBeforeUnmount(() => knots.setOpenSave(null));
// Adding an image counts the cover's thumbnail against the knot's quota too
watch(
  editor,
  (e) => e && extraBlobIds.set(e, () => (cover.value ? [cover.value.id] : [])),
  { immediate: true },
);
watch(
  () => doc.value?.id,
  (id, prev) => {
    knotId.value = id;
    if (id) settings.moveFolded(prev ?? "new", id); // the fold stays with the knot
  },
);
// A new checklist has both toggles on
if (props.start?.type === "checklist")
  meta.value = { ...meta.value, sortChecked: true, groupChecked: true };
// A new image knot starts with the picked images, then a line for a caption
watch(
  editor,
  async (e) => {
    if (!e || props.start?.type !== "image") return;
    await insertImageFiles(e, props.start.files);
    e.chain().focus("end").insertContent({ type: "paragraph" }).run();
  },
  { once: true },
);
/**
 * A knot from a share (ShareView's Edit): the shared images first (the first is the cover),
 * then the text. Put in once the editor's Markdown is ready, so it counts as an edit and is
 * saved like typing (also when the editor is closed at once).
 */
const shared = props.start?.type === "shared" ? props.start : null;
if (shared) {
  const stop = watch(markdown, async (md) => {
    const e = editor.value;
    if (md === null || !e) return;
    stop();
    if (shared.markdown) e.commands.setContent(shared.markdown, { contentType: "markdown" });
    if (!shared.files.length) return;
    e.commands.focus("start");
    await insertImageFiles(e, shared.files);
    // Only images: a line for a caption, as for an image knot
    if (!shared.markdown) e.chain().focus("end").insertContent({ type: "paragraph" }).run();
  });
}
// The folds follow the toggles and the device's fold state
watch(
  () => [meta.value.sortChecked, meta.value.groupChecked, settings.isFolded(foldKey())],
  () => editor.value && refreshChecklist(editor.value),
);
const readOnly = computed(() => !lock.editable.value || !!conflict.value);

// "Edit here instead": the other tab saves and lets go, then this tab opens the knot again
async function editHere() {
  await lock.takeOver();
  emit("reload");
}

/**
 * Another device saved this knot first (a 409, or seen by a sync): keep this
 * device's text as a new knot, then open theirs.
 *
 * The copy gets " [COPY]" after its title (in its text), and this knot's
 * order, category, labels and tags.
 *
 * @returns {Promise<void>} Resolves once the copy is made and theirs is opening
 */
async function keepBoth() {
  try {
    await knots.createKnot(markTitle(markdown.value ?? "", " [COPY]"), meta.value, cover.value);
  } catch {
    toasts.error("Couldn't make the copy.");
    return;
  }
  emit("reload");
}

/**
 * A sync found this knot changed. If another device saved it (a newer
 * revision than this editor's), open the new version, or ask first when there
 * are unsaved edits here.
 *
 * 1. Wait for this editor's own saves (they show up in syncs too).
 * 2. Fetch the knot again.
 * 3. Same revision: it was this editor's save. Newer: no unsaved edits here,
 *    open it; unsaved edits, show the conflict banner.
 */
watch(
  () => knots.changed,
  async ({ ids }) => {
    const id = doc.value?.id;
    if (!id || !ids.includes(id) || !lock.editable.value || conflict.value) return;
    await idle();
    knots.forget(id);
    const fresh = await knots.prefetch(id).catch(() => null);
    if (!fresh || !doc.value || fresh.initial.doc.revision <= doc.value.revision) return;
    if (dirty.value) conflict.value = fresh.initial.doc;
    else emit("reload");
  },
);

// The knot's card follows syncs (pin, color, labels... changed in another tab or on another
// device): so does this editor
const card = computed(() => knots.cards.find((c) => c.id === doc.value?.id));
watch(
  () => card.value && JSON.stringify(metaOf(card.value)),
  () => card.value && adoptMeta(card.value),
);

// An edit of this knot that waited offline was overtaken by another device: it was kept as a
// copy (the outbox did it), so this editor opens the other device's version
const outbox = useOutboxStore();
watch(
  () => outbox.conflicts,
  (list) => list.some((c) => c.knotId === doc.value?.id) && emit("reload"),
);
const isWide = useMediaQuery("(min-width: 1024px)");
// Header title: changes only once a save is confirmed, not on every keystroke
const title = computed(() => savedTitle.value ?? titleOf(props.initialMarkdown));

// Back to the index; reuse the history entry when we came from there
const router = useRouter();
function close() {
  if (window.history.state?.back === "/knots") router.back();
  else router.push("/knots");
}

/**
 * Deletes the knot (it goes to the trash), then goes back to the index.
 *
 * 1. Save what is not saved yet, so leaving the page has nothing left to
 *    send to a deleted knot.
 * 2. Delete it, if it was ever saved (a blank new knot never is). Offline,
 *    the delete waits in the outbox like any other.
 * 3. Close the editor.
 *
 * @returns {Promise<void>} Resolves once the editor is closed
 */
async function deleteKnot() {
  await process();
  const id = doc.value?.id;
  if (id && (await knots.deleteKnots([id]))) {
    toasts.error("Couldn't delete this knot. It's still tied.");
    return;
  }
  close();
}

// Not when the first save was triggered by leaving: the URL swap would cancel that navigation
let leaving = false;
onBeforeRouteLeave(() => {
  leaving = true;
});
watch(
  () => doc.value?.id,
  // A new knot's first save, or a knot made offline getting its server id
  (id, prev) =>
    id && !leaving && (prev ? isLocalId(prev) : !props.initial) && emit("created", id),
);

// A new knot's first save: the status shows one knot being tied, then the status again (see
// docs/plans/knot-motifs.md). Skipped with reduced motion
const TYING_MS = 2_600; // the loader ties its knot in about 2.3 s, then holds it tight
const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
const tying = ref(false);
const { start: stopTyingSoon } = useTimeoutFn(() => (tying.value = false), TYING_MS, {
  immediate: false,
});
watch(
  () => doc.value?.id,
  (id, prev) => {
    if (!id || prev || props.initial || reducedMotion.value) return;
    tying.value = true;
    stopTyingSoon();
  },
);

// Same name as the knot's index card, so the card morphs into this editor
// Closing morphs this editor back into its card
watch(
  () => doc.value?.id,
  (id) => id && (knots.activeId = id),
  { immediate: true },
);
const transitionName = computed(() => (doc.value ? `knot-${doc.value.id}` : undefined));
</script>

<template>
  <Splitpanes :horizontal="!isWide" class="default-theme h-full p-4">
    <Pane
      ><RichEditor
        ref="editorPane"
        v-model:preview="showPreview"
        v-model:meta="meta"
        @close="close"
        @delete="deleteKnot"
        :editor="editor"
        :markdown="markdown"
        @plain-input="writePlain"
        @flush-plain="flushPlain"
        :status="status"
        :tying="tying"
        :title="title"
        :read-only="readOnly"
        :style="{ '--knot-vt': transitionName }"
        class="knot-vt h-full overflow-clip"
      >
        <div v-if="conflict" role="alert" class="alert alert-warning flex-wrap" data-conflict>
          <span class="flex-1">This knot was changed on another device. Your edits aren't saved.</span>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-sm" @click="emit('reload')">Load theirs</button>
            <button class="btn btn-sm" @click="keepMine">Keep mine</button>
            <button class="btn btn-sm btn-primary" @click="keepBoth">Keep both</button>
          </div>
        </div>
        <div
          v-else-if="!lock.editable.value"
          role="alert"
          class="alert alert-info flex-wrap"
          data-locked
        >
          <span class="flex-1">
            {{
              lock.state.value === "taken"
                ? "Now being edited in another tab."
                : "This knot is open in another tab."
            }}
          </span>
          <button class="btn btn-sm" @click="editHere">Edit here instead</button>
        </div>
      </RichEditor></Pane
    >
    <Pane v-if="showPreview"
      ><EditorVisualizer :editor="editor" class="h-full overflow-auto"
    /></Pane>
  </Splitpanes>
</template>
