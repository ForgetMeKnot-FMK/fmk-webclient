<script setup lang="ts">
import EditorVisualizer from "@/components/EditorVisualizer.vue";
import RichEditor from "@/components/RichEditor.vue";
import { useAutosave, type AutosaveInitial } from "@/composables/useAutosave";
import { useVizelEditor } from "@vizel/vue";
import { useMediaQuery } from "@vueuse/core";
import { Pane, Splitpanes } from "splitpanes";
import "splitpanes/dist/splitpanes.css";
import { ref, useTemplateRef } from "vue";
import { useRouter } from "vue-router";

// initial is set when opening an existing knot; omitted for a new one
const props = defineProps<{ initialMarkdown: string; initial?: AutosaveInitial }>();

const editor = useVizelEditor({
  placeholder: "Type '/' for commands...",
  initialMarkdown: props.initialMarkdown,
});

const showPreview = ref(false);

const editorPane = useTemplateRef("editorPane");
const { status, meta } = useAutosave(editor, () => editorPane.value?.$el, props.initial);
const isWide = useMediaQuery("(min-width: 1024px)");

// Back to the index; reuse the history entry when we came from there
const router = useRouter();
function close() {
  if (window.history.state?.back === "/knots") router.back();
  else router.push("/knots");
}

// Same name as the knot's index card, so the card morphs into this editor
const transitionName = props.initial ? `knot-${props.initial.doc.id}` : undefined;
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
        :style="{ viewTransitionName: transitionName }"
        class="h-full overflow-auto"
    /></Pane>
    <Pane v-if="showPreview"
      ><EditorVisualizer :editor="editor" class="h-full overflow-auto"
    /></Pane>
  </Splitpanes>
</template>
