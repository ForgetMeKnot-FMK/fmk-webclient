import { mergeMarkdown, type Lex } from "@/lib/markdownMerge";
import type { Editor } from "@tiptap/core";
import { useDebounceFn } from "@vueuse/core";
import { computed, ref, shallowRef, watch, type Ref } from "vue";

// Text typed in Plain mode reaches the rich editor this long after typing stops, and at least
// this often while it goes on (like autosave's typing pause, VueUse's debounce)
const PLAIN_SYNC_MS = 300;
const PLAIN_SYNC_MAX_MS = 1_000;

/**
 * The knot's Markdown, kept as it was written, so a save rewrites as little as
 * it can.
 *
 * The rich editor writes Markdown its own way (for example `*` becomes `-`). So
 * the text as loaded, or as typed in Plain mode, is kept (`raw`), with what the
 * rich editor made of it (`rawAs`).
 *
 * 1. `raw` starts as the loaded Markdown. `rawAs` is read once the editor is
 *    ready.
 * 2. While the rich editor's Markdown equals `rawAs`, nothing was changed in
 *    Rich: the knot's Markdown is `raw`, exactly as written.
 * 3. After an edit in Rich, only the edited blocks take the editor's form; the
 *    others stay as written (`mergeMarkdown`).
 * 4. Typing in Plain (`write`) sets `raw` at once. The rich editor gets the
 *    text a moment later (`setContent` of the whole text is slow on long
 *    knots), or at once with `flush` (switching back to Rich).
 *
 * Example: "* a\n\nb" is loaded. Editing "b" in Rich gives "* a\n\nb!": the
 * list keeps its `*`.
 *
 * @param {Readonly<Ref<Editor | null | undefined>>} editor The rich editor
 * @param {string} initial The knot's Markdown, as loaded
 * @returns `markdown` (null until the editor is ready), `write(text)` for Plain
 *   mode, `flush()` to bring the rich editor up to date now, and `lex` (the
 *   editor's Markdown lexer)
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

  // The editor's own lexer (marked, with the editor's extra syntax), so blocks split as it reads them
  const lex: Lex = (md) => {
    const m = editor.value!.markdown!.instance;
    return new m.Lexer(m.defaults).lex(md);
  };

  const raw = shallowRef(initial);
  const rawAs = shallowRef<string | null>(null);
  watch(rich, (md) => {
    if (rawAs.value === null && md !== null) rawAs.value = md;
  });
  // Typed in Plain, not in the rich editor yet
  const pending = ref(false);

  const markdown = computed(() => {
    if (rich.value === null) return null;
    if (pending.value || rawAs.value === null || rich.value === rawAs.value) return raw.value;
    try {
      return mergeMarkdown(raw.value, rawAs.value, rich.value, lex);
    } catch {
      return rich.value; // can't be split: the editor's Markdown, as it is
    }
  });

  // Loads `raw` into the rich editor, and notes what it made of it
  function flush() {
    if (!pending.value) return;
    pending.value = false;
    editor.value?.commands.setContent(raw.value, { contentType: "markdown" });
    rawAs.value = editor.value?.getMarkdown() ?? null;
  }
  const flushSoon = useDebounceFn(flush, PLAIN_SYNC_MS, { maxWait: PLAIN_SYNC_MAX_MS });

  /**
   * Text typed in Plain mode: kept as typed, and shown by the rich editor a
   * moment later.
   *
   * @param {string} text The whole text, as Markdown
   */
  function write(text: string) {
    raw.value = text;
    pending.value = true;
    void flushSoon();
  }

  return { markdown, write, flush, lex };
}
