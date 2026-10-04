<script setup lang="ts">
import EditorVisualizer from "@/components/EditorVisualizer.vue";
import RichEditor from "@/components/RichEditor.vue";
import { useAutosave, type AutosaveInitial } from "@/composables/useAutosave";
import { titleOf } from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { useVizelEditor } from "@vizel/vue";
import { useMediaQuery } from "@vueuse/core";
import { Pane, Splitpanes } from "splitpanes";
import "splitpanes/dist/splitpanes.css";
import { computed, ref, useTemplateRef, watch } from "vue";
import { onBeforeRouteLeave, useRouter } from "vue-router";

// initial is set when opening an existing knot; omitted for a new one
const props = defineProps<{ initialMarkdown: string; initial?: AutosaveInitial }>();
// A new knot got its id from the first save
const emit = defineEmits<{ created: [id: string] }>();

const editor = useVizelEditor({
  placeholder: "Type '/' for commands...",
  initialMarkdown: props.initialMarkdown,
});

const showPreview = ref(false);

const editorPane = useTemplateRef("editorPane");
const { status, meta, doc, savedTitle } = useAutosave(editor, () => editorPane.value?.$el, props.initial);
const isWide = useMediaQuery("(min-width: 1024px)");
// Header title: changes only once a save is confirmed, not on every keystroke
const title = computed(() => savedTitle.value ?? titleOf(props.initialMarkdown));

// Back to the index; reuse the history entry when we came from there
const router = useRouter();
function close() {
  if (window.history.state?.back === "/knots") router.back();
  else router.push("/knots");
}

// Not when the first save was triggered by leaving: the URL swap would cancel that navigation
let leaving = false;
onBeforeRouteLeave(() => {
  leaving = true;
});
watch(
  () => doc.value?.id,
  (id, prev) => id && !prev && !props.initial && !leaving && emit("created", id),
);

// Same name as the knot's index card, so the card morphs into this editor
const knots = useKnotsStore();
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
        :editor="editor"
        :status="status"
        :title="title"
        :style="{ '--knot-vt': transitionName }"
        class="knot-vt h-full overflow-hidden"
    /></Pane>
    <Pane v-if="showPreview"
      ><EditorVisualizer :editor="editor" class="h-full overflow-auto"
    /></Pane>
  </Splitpanes>
</template>
