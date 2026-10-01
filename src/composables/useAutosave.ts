import { useSessionStore } from "@/stores/session";
import { getVizelMarkdown, type Editor } from "@vizel/core";
import { useVizelState } from "@vizel/vue";
import {
  onClickOutside,
  onKeyStroke,
  useEventListener,
  useIntervalFn,
  useTimeAgo,
  type MaybeComputedElementRef,
} from "@vueuse/core";
import { computed, ref, watch, type Ref } from "vue";
import { onBeforeRouteLeave } from "vue-router";

const SAVE_URL = "http://localhost:8000/api/v1/knot";
const INTERVAL_MS = 10_000;

export function useAutosave(
  editor: Readonly<Ref<Editor | null>>,
  container: MaybeComputedElementRef,
) {
  // Current editor contents as Markdown
  // Vizel attaches getMarkdown() on the editor's "create" event, so wait for it
  const ready = ref(false);
  const session = useSessionStore();
  watch(
    editor,
    (e, _, onCleanup) => {
      ready.value = !!e?.isInitialized;
      if (!e || ready.value) return;
      const onCreate = () => (ready.value = true);
      e.on("create", onCreate);
      onCleanup(() => e.off("create", onCreate));
    },
    { immediate: true },
  );
  // False positive on linter
  // oxlint-disable-next-line no-unused-vars
  const tick = useVizelState(() => editor.value);
  const markdown = computed(
    () => (tick.value, ready.value && editor.value ? getVizelMarkdown(editor.value) : ""),
  );

  const lastSaved = ref<string | null>(null);
  const saving = ref(false);
  const failed = ref(false);
  const editedAt = ref<Date | null>(null);
  const editedAgo = useTimeAgo(() => editedAt.value ?? new Date());

  // The initially loaded content counts as saved; later changes are edits
  watch(markdown, (md) => {
    if (lastSaved.value === null) lastSaved.value = md;
    else editedAt.value = new Date();
  });

  // Saves run one at a time; each checks for redundancy when it starts
  let queue = Promise.resolve();
  function save(md: string) {
    queue = queue.then(async () => {
      if (md === lastSaved.value) return;
      saving.value = true;
      try {
        const res = await fetch(SAVE_URL, {
          method: "POST",
          // let the request finish if the page closes
          keepalive: true,
          headers: {
            "Content-Type": "application/json",
            ...session.authHeaders,
          },
          body: JSON.stringify({
            encrypted_content: "",
            encrypted_content_iv: "",
            wrapped_knot_key: "",
            wrapped_knot_key_iv: "",
            encrypted_title: "",
            encrypted_title_iv: "",
            // content: md,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        lastSaved.value = md;
        failed.value = false;
      } catch {
        failed.value = true; // retried on the next trigger
      } finally {
        saving.value = false;
      }
    });
    return queue;
  }

  function process() {
    restartTimer(); // any save attempt resets the 10s interval
    return save(markdown.value);
  }

  const { pause, resume } = useIntervalFn(process, INTERVAL_MS);
  function restartTimer() {
    pause();
    resume();
  }

  // Manual and "leaving" triggers
  onKeyStroke(
    (e) => (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s",
    (e) => {
      e.preventDefault();
      process();
    },
  );
  onClickOutside(container, () => process());
  useEventListener(window, "blur", () => process());
  useEventListener(
    document,
    "visibilitychange",
    () => document.visibilityState === "hidden" && process(),
  );
  useEventListener(window, "pagehide", () => process());
  onBeforeRouteLeave(() => {
    process();
  });

  const status = computed(() => {
    if (saving.value) return "Saving…";
    if (failed.value) return "Couldn't save";
    return editedAt.value ? `Edited ${editedAgo.value}` : "";
  });

  return { markdown, status, save, process };
}
