import { api } from "@/lib/FMK/api";
import {
  DEFAULT_META,
  metaOf,
  previewOf,
  seal,
  titleOf,
  type KnotAttributesData,
  type KnotAttributesRow,
  type KnotMeta,
} from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { useSessionStore } from "@/stores/session";
import { useSyncStore } from "@/stores/sync";
import type { Knot } from "@/types/globals";
import { getVizelMarkdown, type Editor } from "@vizel/core";
import { useVizelState } from "@vizel/vue";
import {
  onClickOutside,
  onKeyStroke,
  useEventListener,
  useIntervalFn,
  useTimeAgo,
  watchDebounced,
  type MaybeComputedElementRef,
} from "@vueuse/core";
import sodium from "libsodium-wrappers-sumo";
import { computed, ref, watch, type Ref } from "vue";
import { onBeforeRouteLeave } from "vue-router";

const INTERVAL_MS = 10_000;
const TYPING_IDLE_MS = 1_000;

type KnotPayload = {
  encrypted_content: string;
  encrypted_content_iv: string;
  wrapped_knot_key: string;
  wrapped_knot_key_iv: string;
  encrypted_title: string;
  encrypted_title_iv: string;
};

type KnotAttributesPayload = { data: string; data_iv: string };

// State of an existing knot, when the editor opens one
// meta is null when the knot has no attributes row yet
export type AutosaveInitial = { doc: Knot; knotKey: Uint8Array; meta: KnotMeta | null };

export function useAutosave(
  editor: Readonly<Ref<Editor | null>>,
  container: MaybeComputedElementRef,
  initial?: AutosaveInitial,
) {
  // Current editor contents as Markdown
  // Vizel attaches getMarkdown() on the editor's "create" event, so wait for it
  const ready = ref(false);
  const session = useSessionStore();
  const knots = useKnotsStore();
  const sync = useSyncStore();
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

  // Server-side doc; null for new knots until the first successful POST
  const doc = ref<Knot | null>(initial?.doc ?? null);

  // Attributes row: created (POST) once the knot exists, then updated (PUT)
  // A new knot goes on top of the index; after that, edits never change its position
  const meta = ref<KnotMeta>(metaOf(initial?.meta ?? { ...DEFAULT_META, order: Date.now() }));
  const attributes = computed(
    (): KnotAttributesData => ({
      ...meta.value,
      title: titleOf(markdown.value),
      preview: previewOf(markdown.value),
    }),
  );
  let attributesCreated = !!initial?.meta;
  // Revision of the last attributes row saved here; null until one is
  let attributesRevision: number | null = null;
  // Title as confirmed by the server (a successful /attr save); null until the first one
  const savedTitle = ref<string | null>(null);
  const lastSavedAttributes = ref<string | null>(null);

  // Per-knot encryption key: the existing one, or fresh for a new knot
  const knotKey = initial?.knotKey ?? sodium.crypto_aead_xchacha20poly1305_ietf_keygen();

  const lastSaved = ref<string | null>(null);
  const saving = ref(false);
  const failed = ref(false);
  const editedAt = ref<Date | null>(null);
  const editedAgo = useTimeAgo(() => editedAt.value ?? new Date());

  // The initially loaded content counts as saved; later changes are edits
  watch(markdown, (md) => {
    if (lastSaved.value === null) {
      lastSaved.value = md;
      lastSavedAttributes.value = JSON.stringify(attributes.value);
    } else editedAt.value = new Date();
  });

  function encryptKnot(md: string): KnotPayload {
    if (!session.masterKey) throw new Error("No master key (not logged in)");
    const content = seal(md, knotKey, "content");
    const title = seal(titleOf(md), knotKey, "title");
    const wrapped = seal(knotKey, session.masterKey, "knot_key");
    return {
      encrypted_content: content.data,
      encrypted_content_iv: content.iv,
      encrypted_title: title.data,
      encrypted_title_iv: title.iv,
      wrapped_knot_key: wrapped.data,
      wrapped_knot_key_iv: wrapped.iv,
    };
  }

  function encryptAttributes(json: string): KnotAttributesPayload {
    if (!session.masterKey) throw new Error("No master key (not logged in)");
    const { data, iv } = seal(json, session.masterKey, "knot_attributes");
    return { data, data_iv: iv };
  }

  // Saves may run as the page closes: let them finish
  const KEEPALIVE = { keepalive: true };

  // Keep the index card and the open-knot cache in step with what was just saved
  function syncStore(id: string, savedDoc: Knot) {
    const a = JSON.parse(lastSavedAttributes.value ?? "{}") as KnotAttributesData;
    knots.upsertCard({ ...a, id, updatedAt: Date.now(), revision: attributesRevision ?? undefined });
    knots.remember(id, {
      markdown: lastSaved.value ?? "",
      initial: {
        doc: savedDoc,
        knotKey,
        meta: metaOf({ ...DEFAULT_META, ...a }),
      },
    });
  }

  // Saves run one at a time; each checks for redundancy when it starts
  let queue = Promise.resolve();
  type SaveJob = {
    md: string;
    knot: KnotPayload;
    attrsJson: string;
    attrs: KnotAttributesPayload;
  };
  function save(job: SaveJob) {
    queue = queue.then(async () => {
      const id0 = doc.value?.id;
      // Knot: when content changed, or when a new doc must exist for its attributes
      const knotDue =
        job.md !== lastSaved.value || (!id0 && job.attrsJson !== lastSavedAttributes.value);
      if (!knotDue && attributesCreated && job.attrsJson === lastSavedAttributes.value) return;
      saving.value = true;
      try {
        if (knotDue) {
          // New docs are created with POST; once we have an id, update with PUT.
          // Both return the saved doc (with its id and revision)
          doc.value = id0
            ? await api.put<Knot>(`/knot/${id0}`, job.knot, KEEPALIVE)
            : await api.post<Knot>("/knot", job.knot, KEEPALIVE);
          lastSaved.value = job.md;
          sync.noteRevision(doc.value.revision);
        }
        const id = doc.value?.id;
        if (id && (!attributesCreated || job.attrsJson !== lastSavedAttributes.value)) {
          const attrPath = `/knot/${id}/attr`;
          const row = attributesCreated
            ? await api.put<KnotAttributesRow>(attrPath, job.attrs, KEEPALIVE)
            : await api.post<KnotAttributesRow>(attrPath, job.attrs, KEEPALIVE);
          attributesCreated = true;
          attributesRevision = row.revision;
          sync.noteRevision(row.revision);
          lastSavedAttributes.value = job.attrsJson;
          savedTitle.value = (JSON.parse(job.attrsJson) as KnotAttributesData).title;
        }
        failed.value = false;
        if (id && doc.value && attributesCreated && lastSaved.value !== null)
          syncStore(id, doc.value);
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
    const md = markdown.value;
    // A blank new knot is never created (an existing knot can still be emptied)
    if (!doc.value && !md.trim()) return queue;
    const attrsJson = JSON.stringify(attributes.value);
    const upToDate = md === lastSaved.value && attrsJson === lastSavedAttributes.value;
    if (upToDate && (attributesCreated || !doc.value)) return queue; // nothing new: skip encrypting
    try {
      return save({ md, knot: encryptKnot(md), attrsJson, attrs: encryptAttributes(attrsJson) });
    } catch {
      failed.value = true; // e.g. not logged in
      return queue;
    }
  }

  const { pause, resume } = useIntervalFn(process, INTERVAL_MS);
  function restartTimer() {
    pause();
    resume();
  }

  // Typing pauses the autosave clock...
  watch(markdown, () => pause());
  // ...and 1s after the last edit, a fresh 10s interval starts
  watchDebounced(markdown, () => resume(), { debounce: TYPING_IDLE_MS });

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
    knots.track(process());
  });

  const status = computed(() => {
    if (saving.value) return "Saving…";
    if (failed.value) return "Couldn't save";
    return editedAt.value ? `Edited ${editedAgo.value}` : "";
  });

  return { doc, meta, attributes, savedTitle, markdown, status, save, process };
}
