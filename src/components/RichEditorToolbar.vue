<script setup lang="ts">
import type { ChainedCommands } from "@tiptap/core";
import type { Editor } from "@tiptap/vue-3";
import { Icon } from "@iconify/vue/offline";
import TableInsertMenu from "./TableInsertMenu.vue";
import { insertImageFiles } from "@/lib/editor";
import { useTemplateRef } from "vue";

type Button = {
  label: string;
  labelClass?: string;
  icon?: string;
  title: string;
  active: () => boolean;
  cmd: (c: ChainedCommands) => ChainedCommands;
};

const props = defineProps<{ editor: Editor | null | undefined }>();

const isActive = (name: string, attrs?: Record<string, unknown>) =>
  props.editor?.isActive(name, attrs) ?? false;
const run = (cmd: Button["cmd"]) => props.editor && cmd(props.editor.chain().focus()).run();

/* Image picker */
const picker = useTemplateRef<HTMLInputElement>("picker");
async function onPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  /* Picking the same file will trigger the event again */
  input.value = "";
  if (props.editor && files.length) await insertImageFiles(props.editor, files);
}

/* Text formatting toolbar menu items */
const groups: Button[][] = [
  [
    {
      label: "B",
      labelClass: "font-black",
      title: "Bold",
      active: () => isActive("bold"),
      cmd: (c) => c.toggleBold(),
    },
    {
      label: "I",
      labelClass: "italic font-normal",
      title: "Italic",
      active: () => isActive("italic"),
      cmd: (c) => c.toggleItalic(),
    },
    {
      label: "S",
      labelClass: "line-through font-normal",
      title: "Strike",
      active: () => isActive("strike"),
      cmd: (c) => c.toggleStrike(),
    },
    { label: "</>", title: "Code", active: () => isActive("code"), cmd: (c) => c.toggleCode() },
    {
      label: "==",
      title: "Highlight",
      active: () => isActive("highlight"),
      cmd: (c) => c.toggleHighlight(),
    },
  ],
  [
    {
      label: "H1",
      title: "Heading 1",
      active: () => isActive("heading", { level: 1 }),
      cmd: (c) => c.toggleHeading({ level: 1 }),
    },
    {
      label: "H2",
      title: "Heading 2",
      active: () => isActive("heading", { level: 2 }),
      cmd: (c) => c.toggleHeading({ level: 2 }),
    },
    {
      label: "H3",
      title: "Heading 3",
      active: () => isActive("heading", { level: 3 }),
      cmd: (c) => c.toggleHeading({ level: 3 }),
    },
  ],
  [
    {
      label: "",
      icon: "lucide:list",
      title: "Bullet list",
      active: () => isActive("bulletList"),
      cmd: (c) => c.toggleBulletList(),
    },
    {
      label: "",
      icon: "lucide:list-ordered",
      title: "Ordered list",
      active: () => isActive("orderedList"),
      cmd: (c) => c.toggleOrderedList(),
    },
    {
      label: "",
      icon: "lucide:list-todo",
      title: "Task list",
      active: () => isActive("taskList"),
      cmd: (c) => c.toggleTaskList(),
    },
    {
      label: "",
      icon: "lucide:text-quote",
      title: "Blockquote",
      active: () => isActive("blockquote"),
      cmd: (c) => c.toggleBlockquote(),
    },
  ],
  [
    {
      label: "{ }",
      title: "Code block",
      active: () => isActive("codeBlock"),
      cmd: (c) => c.toggleCodeBlock(),
    },
    {
      label: "▸ Fold",
      title: "Collapsible section",
      active: () => isActive("details"),
      cmd: (c) => (isActive("details") ? c.unsetDetails() : c.setDetails()),
    },
  ],
  [
    { label: "", icon: "lucide:undo-2", title: "Undo", active: () => false, cmd: (c) => c.undo() },
    { label: "", icon: "lucide:redo-2", title: "Redo", active: () => false, cmd: (c) => c.redo() },
  ],
];
</script>

<template>
  <div class="flex flex-wrap gap-2">
    <input
      ref="picker"
      type="file"
      accept="image/*"
      multiple
      class="hidden"
      data-image-picker
      @change="onPicked"
    />
    <template v-for="(group, i) in groups" :key="i">
      <div class="join">
        <button
          v-for="b in group"
          :key="b.title"
          :title="b.title"
          class="btn btn-sm join-item text-soft"
          :class="{ 'btn-active': b.active() }"
          :disabled="!editor"
          @mousedown.prevent
          @click="run(b.cmd)"
        >
          <Icon v-if="b.icon" :icon="b.icon" /><span v-else :class="b.labelClass">{{
            b.label
          }}</span>
        </button>
      </div>
      <TableInsertMenu v-if="group.some((b) => b.title === 'Code block')" :editor="editor" />
      <button
        v-if="group.some((b) => b.title === 'Code block')"
        class="btn btn-sm text-soft"
        title="Insert image"
        :disabled="!editor"
        @mousedown.prevent
        @click="picker?.click()"
      >
        <Icon icon="lucide:image-plus" />
      </button>
    </template>
  </div>
</template>
