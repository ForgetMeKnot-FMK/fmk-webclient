import type { Editor } from "@tiptap/core";
import { computed, ref, shallowRef, watch, type Ref } from "vue";

/**
 * The knot's Markdown, kept as it was written, so a save never rewrites it.
 *
 * The rich editor writes Markdown its own way (for example `*` becomes `-`). So
 * the text as loaded, or as typed in Plain mode, is kept (`raw`). It is the
 * knot's Markdown for as long as the rich editor still holds the same content.
 *
 * 1. `raw` starts as the loaded Markdown. `rawAs` is what the rich editor
 *    makes of it, read once the editor is ready.
 * 2. While the rich editor's Markdown equals `rawAs`, nothing was changed in
 *    Rich: the knot's Markdown is `raw`, exactly as written.
 * 3. An edit in Rich changes the editor's Markdown: from then on that is the
 *    knot's Markdown.
 * 4. Typing in Plain (`write`) sets `raw` to the typed text, loads it into the
 *    rich editor, and notes what the editor made of it.
 *
 * Example: "* a" is loaded. The editor makes "- a" of it, so the knot stays
 * "* a" until something is changed in Rich.
 *
 * @param {Readonly<Ref<Editor | null | undefined>>} editor The rich editor
 * @param {string} initial The knot's Markdown, as loaded
 * @returns `markdown` (null until the editor is ready), and `write(text)` for Plain mode
 */
export function useKnotMarkdown(editor: Readonly<Ref<Editor | null | undefined>>, initial: string) {
  // The editor's Markdown is ready after its "create" event. getMarkdown() isn't reactive:
  // each transaction bumps `version`, so `rich` is read again
  const ready = ref(false);
  const version = ref(0);
  watch(
    editor,
    (e, _, onCleanup) => {
      ready.value = !!e?.isInitialized;
      if (!e) return;
      const onCreate = () => (ready.value = true);
      const bump = () => version.value++;
      e.on("create", onCreate);
      e.on("transaction", bump);
      onCleanup(() => (e.off("create", onCreate), e.off("transaction", bump)));
    },
    { immediate: true },
  );
  const rich = computed(() =>
    version.value >= 0 && ready.value && editor.value ? editor.value.getMarkdown() : null,
  );

  const raw = shallowRef(initial);
  const rawAs = shallowRef<string | null>(null);
  watch(rich, (md) => {
    if (rawAs.value === null && md !== null) rawAs.value = md;
  });

  const markdown = computed(() => {
    if (rich.value === null) return null;
    return rawAs.value === null || rich.value === rawAs.value ? raw.value : rich.value;
  });

  /**
   * Text typed in Plain mode: kept as typed, and shown by the rich editor.
   *
   * @param {string} text The whole text, as Markdown
   */
  function write(text: string) {
    raw.value = text;
    editor.value?.commands.setContent(text, { contentType: "markdown" });
    rawAs.value = editor.value?.getMarkdown() ?? null;
  }

  return { markdown, write };
}
