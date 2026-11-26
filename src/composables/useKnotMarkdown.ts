import { mergeMarkdown, type Lex } from "@/lib/markdownMerge";
import type { Editor } from "@tiptap/core";
import { useDebounceFn } from "@vueuse/core";
import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from "vue";

/**
 * Whenever anything is written in the plain editor, we sync it with the rich editor
 * after the following delay, when typing stops. Debounced.
 */
const PLAIN_SYNC_MS = 300;
const PLAIN_SYNC_MAX_MS = 1_000;

/**
 * The knot's markdown.
 *
 * The rich editor can change some markdown, e.g. `*` will become `-` to represent
 * an unordered list item. When writing with the plain editor, we need to preserve
 * what the user has typed, as `raw`. The rich editor's interpretation of it, can
 * be read using `rawAs`.
 *
 * Notes:
 * 1. The initial state is `raw`, whereas `rawAs` is read once the editor is ready.
 * 2. We compare the rich editor's Markdown and `rawAs` to check for changes.
 * 3. If using the rich editor, only the edited blocks will take the rich editor's
 *    interpretation, while the rest of the blocks will not have their contents
 *    changed.
 * 4. Using the plain editor will set `raw` immediately. The text will be available
 *    on the rich editor after a slight delay and debounce.
 * 5. Using `flush` will make the text available on the rich editor immediately. We
 *    do this only when switching to the rich editor.
 *
 * Example:
 * 1. "* a\n\nb" is loaded (written using the plain editor).
 * 2. Editing "b" in Rich gives "* a\n\nb!".
 * 3. The list will preserve its `*` (instead of using a `-`).
 *
 * @param {Readonly<Ref<Editor | null | undefined>>} editor The rich editor
 * @param {string} initial The knot's Markdown, as loaded
 * @returns `markdown` (null until the editor is ready), `write(text)` for Plain
 *          mode, `flush()` to sync with the rich editor immediately, and `lex`
 *          (the editor's Markdown lexer)
 */
export function useKnotMarkdown(
  editor: Readonly<Ref<Editor | null | undefined>>,
  initial: string,
): {
  markdown: ComputedRef<string | null>;
  write: (text: string) => void;
  flush: () => void;
  lex: Lex;
} {
  /**
   * Whether the editor's markdown is ready after its "create" event.
   *
   * Since `getMarkdown()` is not reactive, we bump up the `version` on each
   * transaction, so that `rich` is read again.
   */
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

  const lex: Lex = (md) => {
    const m = editor.value!.markdown!.instance;
    return new m.Lexer(m.defaults).lex(md);
  };

  const raw = shallowRef(initial);
  const rawAs = shallowRef<string | null>(null);
  watch(rich, (md) => {
    if (rawAs.value === null && md !== null) rawAs.value = md;
  });

  /* Whether we have writes in the plain editor which are not in the rich editor yet */
  const pending = ref(false);

  const markdown = computed(() => {
    if (rich.value === null) return null;
    if (pending.value || rawAs.value === null || rich.value === rawAs.value) return raw.value;
    try {
      return mergeMarkdown(raw.value, rawAs.value, rich.value, lex);
    } catch {
      return rich.value;
    }
  });

  function flush() {
    if (!pending.value) return;
    pending.value = false;
    editor.value?.commands.setContent(raw.value, { contentType: "markdown" });
    rawAs.value = editor.value?.getMarkdown() ?? null;
  }
  const flushSoon = useDebounceFn(flush, PLAIN_SYNC_MS, { maxWait: PLAIN_SYNC_MAX_MS });

  /**
   * Write the text typed in the plain editor as the `raw` value, and eventually put
   * it in the rich editor as well.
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
