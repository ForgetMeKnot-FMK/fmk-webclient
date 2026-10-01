<script setup lang="ts">
import EditorVisualizer from "@/components/EditorVisualizer.vue";
import RichEditor from "@/components/RichEditor.vue";
import { useAutosave } from "@/composables/useAutosave";
import { useVizelEditor } from "@vizel/vue";
import { useMediaQuery } from "@vueuse/core";
import { Pane, Splitpanes } from "splitpanes";
import "splitpanes/dist/splitpanes.css";
import { ref, useTemplateRef } from "vue";

const editor = useVizelEditor({
  placeholder: "Type '/' for commands...",
  initialMarkdown: "# Hello Vizel\n\nStart **typing** here.",
});

const showPreview = ref(false);

const editorPane = useTemplateRef("editorPane");
const { status } = useAutosave(editor, () => editorPane.value?.$el);
const isWide = useMediaQuery("(min-width: 1024px)");
</script>

<template>
  <Splitpanes :horizontal="!isWide" class="default-theme h-full p-4">
    <Pane
      ><RichEditor
        ref="editorPane"
        v-model:preview="showPreview"
        :editor="editor"
        :status="status"
        class="h-full overflow-auto"
    /></Pane>
    <Pane v-if="showPreview"
      ><EditorVisualizer :editor="editor" class="h-full overflow-auto"
    /></Pane>
  </Splitpanes>
</template>
