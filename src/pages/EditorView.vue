<script setup lang="ts">
import KnotLoader from "@/components/KnotLoader.vue";
import KnotEditor from "@/components/KnotEditor.vue";
import { NotOnDeviceError, useKnotsStore, type OpenedKnot } from "@/stores/knots";
import { useNewKnotStore } from "@/stores/newKnot";
import { isLocalId } from "@/stores/outbox";
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

const route = useRoute();
const router = useRouter();
const knots = useKnotsStore();

// /editor = new knot, /editor/:id = existing knot
const knotId = computed(() => route.params.id as string | undefined);

// How a new knot starts (?type=checklist, ?type=image with the picked images, or
// ?type=shared with what another app shared)
type Start =
  | { type: "checklist" }
  | { type: "image"; files: File[] }
  | { type: "shared"; markdown: string; files: File[] };
const state = ref<{ markdown: string; initial?: OpenedKnot["initial"]; start?: Start } | null>(
  null,
);
const newKnot = useNewKnotStore();
function startOf(type: unknown): Start | undefined {
  if (type === "checklist") return { type: "checklist" };
  if (type === "image") {
    const files = newKnot.take();
    return files.length ? { type: "image", files } : undefined;
  }
  if (type === "shared") {
    const share = newKnot.takeShared();
    return share ? { type: "shared", ...share } : undefined;
  }
}
const error = ref("");
// Why a knot couldn't open: offline, a knot this device never opened has no copy here
const openError = (e: unknown) =>
  e instanceof NotOnDeviceError
    ? "This knot isn't on this device yet. Open it once you're back online."
    : "Couldn't open this knot.";

// Identifies the mounted editor; only changes when a different knot is opened
const editorKey = ref("");
let newCount = 0;
// Id of the new knot this editor just created (its URL was swapped to /editor/:id)
let adoptedId: string | undefined;

watch(
  [knotId, () => route.query.type],
  async ([id]) => {
    error.value = "";
    // Our own /editor → /editor/:id swap: keep the mounted editor (cursor, undo, autosave)
    if (id && id === adoptedId) return;
    adoptedId = undefined;
    if (!id) {
      state.value = { markdown: "", start: startOf(route.query.type) };
      editorKey.value = `new-${++newCount}`;
      return;
    }
    editorKey.value = id;
    // Prefetched: render synchronously, so the card can morph straight into the editor
    const hit = knots.cached(id);
    if (hit) {
      state.value = hit;
      return;
    }
    state.value = null;
    try {
      state.value = await knots.prefetch(id);
    } catch (e) {
      console.error(e);
      error.value = openError(e);
    }
  },
  { immediate: true },
);

/**
 * Opens the knot again, as the server has it now (another tab or device saved
 * it): drop the copy kept in memory, fetch it, and give it a fresh editor.
 *
 * @returns {Promise<void>} Resolves once it is open again
 */
async function reload() {
  const id = knotId.value ?? adoptedId;
  if (!id) return;
  knots.forget(id);
  state.value = null; // the old editor goes (and lets go of its lock) before the new one comes
  editorKey.value = `${id}-${++newCount}`;
  try {
    state.value = await knots.prefetch(id);
  } catch (e) {
    console.error(e);
    error.value = openError(e);
  }
}

// First save of a new knot, or a knot made offline getting its server id: point the URL at it,
// so reload/back reopen the same knot
function onCreated(id: string) {
  if (knotId.value && !isLocalId(knotId.value)) return;
  adoptedId = id;
  router.replace(`/editor/${id}`);
}
</script>

<template>
  <div v-if="error" class="hero h-full">
    <div role="alert" class="alert">{{ error }}</div>
  </div>
  <div v-else-if="!state" class="hero h-full">
    <KnotLoader class="text-base-content" />
  </div>
  <!-- key: a different knot gets a fresh editor and autosave state -->
  <KnotEditor
    v-else
    :key="editorKey"
    :initial-markdown="state.markdown"
    :initial="state.initial"
    :start="state.start"
    @created="onCreated"
    @reload="reload"
  />
</template>
