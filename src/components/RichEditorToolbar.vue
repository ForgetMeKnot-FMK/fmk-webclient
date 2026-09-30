<script setup lang="ts">
import type { ChainedCommands, Editor } from "@vizel/core";
import { useVizelState } from "@vizel/vue";

type Button = {
  label: string;
  title: string;
  active: () => boolean;
  cmd: (c: ChainedCommands) => ChainedCommands;
};

const props = defineProps<{ editor: Editor | null }>();
const tick = useVizelState(() => props.editor);

const isActive = (name: string, attrs?: Record<string, unknown>) => (tick.value, props.editor?.isActive(name, attrs) ?? false);
const run = (cmd: Button["cmd"]) => props.editor && cmd(props.editor.chain().focus()).run();

const groups: Button[][] = [
  [
    { label: "B", title: "Bold", active: () => isActive("bold"), cmd: (c) => c.toggleBold() },
    { label: "I", title: "Italic", active: () => isActive("italic"), cmd: (c) => c.toggleItalic() },
    { label: "S", title: "Strike", active: () => isActive("strike"), cmd: (c) => c.toggleStrike() },
    { label: "</>", title: "Code", active: () => isActive("code"), cmd: (c) => c.toggleCode() },
  ],
  [
    { label: "H1", title: "Heading 1", active: () => isActive("heading", { level: 1 }), cmd: (c) => c.toggleHeading({ level: 1 }) },
    { label: "H2", title: "Heading 2", active: () => isActive("heading", { level: 2 }), cmd: (c) => c.toggleHeading({ level: 2 }) },
    { label: "H3", title: "Heading 3", active: () => isActive("heading", { level: 3 }), cmd: (c) => c.toggleHeading({ level: 3 }) },
  ],
  [
    { label: "• List", title: "Bullet list", active: () => isActive("bulletList"), cmd: (c) => c.toggleBulletList() },
    { label: "1. List", title: "Ordered list", active: () => isActive("orderedList"), cmd: (c) => c.toggleOrderedList() },
    { label: "Quote", title: "Blockquote", active: () => isActive("blockquote"), cmd: (c) => c.toggleBlockquote() },
  ],
  [
    { label: "Undo", title: "Undo", active: () => false, cmd: (c) => c.undo() },
    { label: "Redo", title: "Redo", active: () => false, cmd: (c) => c.redo() },
  ],
];
</script>

<template>
  <div class="flex flex-wrap gap-2">
    <div v-for="(group, i) in groups" :key="i" class="join">
      <button
        v-for="b in group"
        :key="b.title"
        :title="b.title"
        class="btn btn-sm join-item"
        :class="{ 'btn-active': b.active() }"
        :disabled="!editor"
        @click="run(b.cmd)"
      >{{ b.label }}</button>
    </div>
  </div>
</template>
