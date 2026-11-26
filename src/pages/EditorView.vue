<script setup lang="ts">
import KnotEditor from "@/components/KnotEditor.vue";
import KnotLoader from "@/components/KnotLoader.vue";
import { NotOnDeviceError, useKnotsStore, type OpenedKnot } from "@/stores/knots";
import { useNewKnotStore } from "@/stores/newKnot";
import { isLocalId } from "@/stores/outbox";
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

const route = useRoute();
const router = useRouter();
const knots = useKnotsStore();

/**
 * Knot ID from the route params, if available.
 *
 * + New blank knot =>  `/editor`
 * + Existing knot  =>  `/editor/:id`
 */
const knotId = computed(() => route.params.id as string | undefined);

/**
 * Initial type of a knot. We can get the type from the URL query parameters,
 * e.g. `?type=checklist`, `?type=image`, etc.
 *
 * For shares from another app (PWA), the type is `shared`.
 */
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

const openError = (e: unknown) =>
  e instanceof NotOnDeviceError
    ? "This knot isn't on this device yet. Open it once you're back online."
    : "Couldn't open this knot.";

/* Mounted editor ref */
const editorKey = ref("");
let newCount = 0;

/* When changing from `/editor` to `/editor/:id`, this is what will go in the route param */
let adoptedId: string | undefined;

watch(
  [knotId, () => route.query.type],
  async ([id]) => {
    error.value = "";
    /**
     * If we are making the change from the `/editor` to `editor/:id` in the current editor,
     * the editor states need to be saved, i.e. the cursor, undo, autosave, etc.
     */
    if (id && id === adoptedId) return;
    adoptedId = undefined;
    if (!id) {
      state.value = { markdown: "", start: startOf(route.query.type) };
      editorKey.value = `new-${++newCount}`;
      return;
    }
    editorKey.value = id;

    const hit = knots.cached(id);
    if (hit) {
      state.value = hit;
      return;
    }
    state.value = null;
    try {
      /* Prefetch must happen synchronously, card -> editor morph will be buggy otherwise */
      state.value = await knots.prefetch(id);
    } catch (e) {
      console.error(e);
      error.value = openError(e);
    }
  },
  { immediate: true },
);

/**
 * Reload a knot afresh, from the server.
 *
 * It will replace the device copy with the fetched copy, and put it in a fresh editor.
 *
 * @returns {Promise<void>} Resolves once it is open again
 */
async function reload(): Promise<void> {
  const id = knotId.value ?? adoptedId;
  if (!id) return;
  knots.forget(id);
  state.value = null;
  editorKey.value = `${id}-${++newCount}`;
  try {
    state.value = await knots.prefetch(id);
  } catch (e) {
    console.error(e);
    error.value = openError(e);
  }
}

/**
 * Uses the knot's new server ID as the adopted ID and the route parameter ID.
 *
 * After an initial save of a new knot (or an offline-created knot),
 * on the server, the server ID is received for the first time.
 *
 * In this case, the URL will need to point at `/editor/:serverID`.
 *
 * @param {string} id The new server-provided ID for a saved knot
 */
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
  <KnotEditor v-else :key="editorKey" :initial-markdown="state.markdown" :initial="state.initial" :start="state.start"
    @created="onCreated" @reload="reload" />
</template>
