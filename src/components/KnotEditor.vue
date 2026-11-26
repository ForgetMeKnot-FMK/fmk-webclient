<script setup lang="ts">
import RichEditor from "@/components/RichEditor.vue";
import { useAutosave, type AutosaveInitial } from "@/composables/useAutosave";
import { useKnotLock } from "@/composables/useKnotLock";
import { useKnotMarkdown } from "@/composables/useKnotMarkdown";
import { editorExtensions, insertImageFiles, refreshChecklist } from "@/lib/editor";
import { markTitle, metaOf, titleOf } from "@/lib/FMK/crypto";
import { extraBlobIds } from "@/lib/knotImages";
import { useKnotsStore } from "@/stores/knots";
import { isLocalId, useOutboxStore } from "@/stores/outbox";
import { useSettingsStore } from "@/stores/settings";
import { useToastsStore } from "@/stores/toasts";
import { useEditor } from "@tiptap/vue-3";
import { useMediaQuery, useTimeoutFn } from "@vueuse/core";
import { Pane, Splitpanes } from "splitpanes";
import "splitpanes/dist/splitpanes.css";
import { computed, defineAsyncComponent, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import { onBeforeRouteLeave, useRouter } from "vue-router";

/* Only load on first "preview" */
const EditorVisualizer = defineAsyncComponent(() => import("@/components/EditorVisualizer.vue"));

const props = defineProps<{
  initialMarkdown: string;
  initial?: AutosaveInitial;
  start?:
    | { type: "checklist" }
    | { type: "image"; files: File[] }
    | { type: "shared"; markdown: string; files: File[] };
}>();

const emit = defineEmits<{ created: [id: string]; reload: [] }>();

const knots = useKnotsStore();
const toasts = useToastsStore();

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

  /* An empty checklist will count as saved to prevent blank checklist knots */
  onCreate: ({ editor: e }) => {
    if (props.start?.type === "checklist") e.chain().focus().toggleTaskList().run();
  },

  editorProps: {
    attributes: {
      class: [
        "prose max-w-none min-h-full py-2 focus:outline-none [&_li>p]:my-0",
        "[&_blockquote_p]:before:content-none [&_blockquote_p]:after:content-none",
      ].join(" "),
    },
  },
});

const showPreview = ref(false);

const editorPane = useTemplateRef("editorPane");

const {
  markdown,
  write: writePlain,
  flush: flushPlain,
} = useKnotMarkdown(editor, props.initialMarkdown);

/* Knot locking */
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

/* Saving from outside the editor */
const saveHere = async () => {
  await process();
  await idle();
};
knots.setOpenSave(saveHere);
onBeforeUnmount(() => knots.setOpenSave(null));

/* Extra blob IDs will contain the cover thumbnail's blob ID */
watch(editor, (e) => e && extraBlobIds.set(e, () => (cover.value ? [cover.value.id] : [])), {
  immediate: true,
});

watch(
  () => doc.value?.id,
  (id, prev) => {
    knotId.value = id;
    if (id) settings.moveFolded(prev ?? "new", id);
  },
);

if (props.start?.type === "checklist")
  meta.value = { ...meta.value, sortChecked: true, groupChecked: true };

/* Image type knots will have the images first, then a line for the caption */
watch(
  editor,
  async (e) => {
    if (!e || props.start?.type !== "image") return;
    await insertImageFiles(e, props.start.files);
    e.chain().focus("end").insertContent({ type: "paragraph" }).run();
  },
  { once: true },
);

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
    if (!shared.markdown) e.chain().focus("end").insertContent({ type: "paragraph" }).run();
  });
}

watch(
  () => [meta.value.sortChecked, meta.value.groupChecked, settings.isFolded(foldKey())],
  () => editor.value && refreshChecklist(editor.value),
);

const readOnly = computed(() => !lock.editable.value || !!conflict.value);

/* Knot lock takeover ("Edit here instead") */
async function editHere() {
  await lock.takeOver();
  emit("reload");
}

/**
 * Keep both copies when facing a conflict with another device saving the same knot
 * on the same revision first. The "keep both" strategy will store the current device's
 * edit as a new knot.
 *
 * Then the copy version (current edits) is opened. It also removes the old version
 * of the knot from the local cache.
 *
 * @returns {Promise<void>} Resolves once the copy is made
 */
async function keepBoth(): Promise<void> {
  let copyId: string;
  try {
    copyId = await knots.createKnot(
      markTitle(markdown.value ?? "", " [COPY]"),
      meta.value,
      cover.value,
    );
  } catch {
    toasts.error("Couldn't make the copy.");
    return;
  }
  openCopy(copyId);
}

function openCopy(copyId: string) {
  const id = doc.value?.id;
  if (id) knots.forget(id);
  router.replace(`/editor/${copyId}`);
}

/**
 * Runs on knot changes. If the change is done on another device's editor, then we open
 * the new version. We ask the user first in case there are unsaved changes locally.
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

const card = computed(() => knots.cards.find((c) => c.id === doc.value?.id));
watch(
  () => card.value && JSON.stringify(metaOf(card.value)),
  () => card.value && adoptMeta(card.value),
);

/* Outbox conflicts with another device's edits */
const outbox = useOutboxStore();
watch(
  () => outbox.conflicts,
  (list) => {
    const hit = list.find((c) => c.knotId === doc.value?.id);
    if (hit) openCopy(hit.copyId);
  },
);
const isWide = useMediaQuery("(min-width: 1024px)");

const title = computed(() => savedTitle.value ?? titleOf(props.initialMarkdown));

const router = useRouter();
function close() {
  if (window.history.state?.back === "/knots") router.back();
  else router.push("/knots");
}

/**
 * Deletes the knot (move to trash).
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

/**
 * First save (online/offline) will lead to a URL change, which does
 * not classify as "leaving". We only update the URL in such a case.
 */
let leaving = false;
onBeforeRouteLeave(() => {
  leaving = true;
});
watch(
  () => doc.value?.id,
  (id, prev) => id && !leaving && (prev ? isLocalId(prev) : !props.initial) && emit("created", id),
);

/* Knot tying animation duration */
const TYING_MS = 2_600;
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

/* Card <-> editor morph  */
watch(
  () => doc.value?.id,
  (id) => id && (knots.activeId = id),
  { immediate: true },
);

const transitionName = computed(() => (doc.value ? `knot-${doc.value.id}` : undefined));
</script>

<template>
  <Splitpanes :horizontal="!isWide" class="default-theme h-full p-4">
    <Pane>
      <RichEditor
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
          <span class="flex-1"
            >This knot was changed on another device. Your edits aren't saved.</span
          >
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
      </RichEditor>
    </Pane>
    <Pane v-if="showPreview">
      <EditorVisualizer :editor="editor" class="h-full overflow-auto" />
    </Pane>
  </Splitpanes>
</template>
