import {
  DEFAULT_META,
  metaOf,
  previewOf,
  seal,
  titleOf,
  type KnotAttributesData,
  type KnotMeta,
} from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { newLocalId, useOutboxStore, type KnotAttributesWriteResult } from "@/stores/outbox";
import { useSessionStore } from "@/stores/session";
import type { Knot } from "@/types/globals";
import {
  onClickOutside,
  onKeyStroke,
  useEventListener,
  useIntervalFn,
  useThrottleFn,
  useTimeAgo,
  watchDebounced,
  type MaybeComputedElementRef,
} from "@vueuse/core";
import sodium from "libsodium-wrappers-sumo";
import { computed, ref, watch, type Ref } from "vue";
import { onBeforeRouteLeave } from "vue-router";

const INTERVAL_MS = 10_000;
const TYPING_IDLE_MS = 2_000; // a pause in typing this long saves at once (phones have no Ctrl+S)
const AFTER_TYPING_MIN_GAP_MS = 5_000; // at most one of those saves per this long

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

/**
 * Saves the knot open in the editor, encrypted, without a save button.
 *
 * 1. It saves 2s after typing stops (at most once per 5s, for phones without
 *    Ctrl+S), every 10s (the clock waits while typing), on Ctrl/Cmd+S, on a
 *    click outside the editor, when the window loses focus or the tab is
 *    hidden, and when leaving the page.
 * 2. Opening a knot does not count as an edit: nothing is saved until it
 *    changes.
 * 3. A new knot is created on its first save (POST), not while it is blank.
 *    Later saves update it (PUT).
 * 4. The knot's attributes (title, preview, pin, color, labels...) are saved
 *    after it, only when they changed.
 * 5. Saves run one at a time. A failed save sets `status` to "Couldn't save",
 *    and the next trigger tries again.
 *
 * @param {Readonly<Ref<string | null>>} markdown The knot's Markdown (see useKnotMarkdown); null
 *   until the editor is ready
 * @param {MaybeComputedElementRef} container The editor's element (a click outside it saves)
 * @param {AutosaveInitial} [initial] The knot being opened; none for a new knot
 * @returns The saved knot (`doc`), its editable `meta`, `status`, the title
 *   the server has (`savedTitle`), and `process()` to save now
 */
export function useAutosave(
  markdown: Readonly<Ref<string | null>>,
  container: MaybeComputedElementRef,
  initial?: AutosaveInitial,
) {
  const session = useSessionStore();
  const knots = useKnotsStore();

  // Server-side doc; null for new knots until the first successful POST
  const doc = ref<Knot | null>(initial?.doc ?? null);

  // Attributes row: created (POST) once the knot exists, then updated (PUT)
  // A new knot goes on top of the index; after that, edits never change its position
  const meta = ref<KnotMeta>(metaOf(initial?.meta ?? { ...DEFAULT_META, order: Date.now() }));
  const attributes = computed(
    (): KnotAttributesData => ({
      ...meta.value,
      title: titleOf(markdown.value ?? ""),
      preview: previewOf(markdown.value ?? ""),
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
  // The last save is waiting in the outbox (offline)
  const waiting = ref(false);
  const outbox = useOutboxStore();
  // Sent later, in the background: nothing waits any more
  watch(
    () => outbox.count,
    (n) => n === 0 && (waiting.value = false),
  );
  // A knot made offline got its server id
  watch(
    () => doc.value && outbox.renamed[doc.value.id],
    (knot) => knot && (doc.value = knot),
  );
  const editedAt = ref<Date | null>(null);
  const editedAgo = useTimeAgo(() => editedAt.value ?? new Date());

  // The content once the editor is ready counts as saved (a new knot: empty); later changes are
  // edits
  watch(
    markdown,
    (md) => {
      if (md === null) return;
      if (lastSaved.value === null) {
        lastSaved.value = md;
        lastSavedAttributes.value = JSON.stringify(attributes.value);
      } else editedAt.value = new Date();
    },
    { immediate: true },
  );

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


  // A new knot saved while offline: the doc it will be, with a local id for now
  function localDoc(id: string, knot: KnotPayload): Knot {
    const now = new Date().toISOString();
    return {
      ...knot,
      id,
      owner_id: "",
      key_version: 1,
      revision: 0,
      created_at: now,
      updated_at: now,
    };
  }

  // Keep the index card and the open-knot cache in step with what was just saved
  function syncStore(id: string, savedDoc: Knot) {
    const a = JSON.parse(lastSavedAttributes.value ?? "{}") as KnotAttributesData;
    knots.upsertCard({
      ...a,
      id,
      updatedAt: Date.now(),
      revision: attributesRevision ?? undefined,
    });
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
  /**
   * Queues one save. When its turn comes, it first checks what still needs saving
   * (an earlier save may have covered it).
   *
   * 1. The knot, when its content changed, or when a new knot must exist before
   *    its attributes can be saved.
   * 2. Then the attributes, when they changed (POST the first time, then PUT).
   * 3. Each answer's revision goes to the sync store, and the index card and the
   *    opened-knot cache are updated.
   *
   * @param {SaveJob} job What to save: the Markdown and the encrypted knot and attributes
   * @returns {Promise<void>} The queue, resolved when this save is done (failures set `failed`)
   */
  function save(job: SaveJob) {
    queue = queue.then(async () => {
      const id0 = doc.value?.id;
      // Knot: when content changed, or when a new doc must exist for its attributes
      const knotDue =
        job.md !== lastSaved.value || (!id0 && job.attrsJson !== lastSavedAttributes.value);
      if (!knotDue && attributesCreated && job.attrsJson === lastSavedAttributes.value) return;
      saving.value = true;
      try {
        let allSent = true;
        if (knotDue) {
          // New docs are created with POST; once we have an id, update with PUT. Offline, the
          // change waits in the outbox, and a new knot gets a local id until the server has it
          const knotId = id0 ?? newLocalId();
          const res = await outbox.write<Knot>({
            kind: "knot",
            knotId,
            create: !id0,
            body: job.knot,
          });
          if (res.sent) doc.value = res.response;
          else if (!id0) doc.value = localDoc(knotId, job.knot);
          allSent &&= res.sent;
          lastSaved.value = job.md;
        }
        const id = doc.value?.id;
        if (id && (!attributesCreated || job.attrsJson !== lastSavedAttributes.value)) {
          const res = await outbox.write<KnotAttributesWriteResult>({
            kind: "attrs",
            knotId: id,
            create: !attributesCreated,
            body: job.attrs,
          });
          attributesCreated = true;
          if (res.sent) attributesRevision = res.response.revision;
          allSent &&= res.sent;
          lastSavedAttributes.value = job.attrsJson;
          savedTitle.value = (JSON.parse(job.attrsJson) as KnotAttributesData).title;
        }
        failed.value = false;
        if (knotDue || !allSent) waiting.value = !allSent;
        if (id && doc.value && attributesCreated && lastSaved.value !== null)
          syncStore(id, doc.value);
      } catch (e) {
        console.error("[autosave] save failed", e);
        failed.value = true; // retried on the next trigger
      } finally {
        saving.value = false;
      }
    });
    return queue;
  }

  /**
   * Saves now if anything changed. Called by every trigger (timer, Ctrl/Cmd+S,
   * blur, leaving the page...).
   *
   * Skips a blank new knot, and anything already saved. Otherwise it encrypts the
   * current Markdown and attributes and queues a `save`. Any call restarts the 10s
   * timer.
   *
   * @returns {Promise<void>} The save queue
   */
  function process() {
    restartTimer(); // any save attempt resets the 10s interval
    const md = markdown.value;
    if (md === null) return queue; // the editor isn't ready
    // A blank new knot is never created (an existing knot can still be emptied)
    if (!doc.value && !md.trim()) return queue;
    const attrsJson = JSON.stringify(attributes.value);
    const upToDate = md === lastSaved.value && attrsJson === lastSavedAttributes.value;
    if (upToDate && (attributesCreated || !doc.value)) return queue; // nothing new: skip encrypting
    try {
      return save({ md, knot: encryptKnot(md), attrsJson, attrs: encryptAttributes(attrsJson) });
    } catch (e) {
      console.error("[autosave] couldn't encrypt the knot", e);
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
  // ...and 2s after the last edit, it saves at once (which restarts the 10s clock). Those saves
  // are throttled: one that comes too soon after the last is skipped, and the clock (running
  // again) saves instead, so a save never lands in the middle of typing
  const saveAfterTyping = useThrottleFn(() => process(), AFTER_TYPING_MIN_GAP_MS, false, true);
  watchDebounced(
    markdown,
    () => {
      resume();
      saveAfterTyping();
    },
    { debounce: TYPING_IDLE_MS },
  );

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
  // The last save failed (and didn't wait on the device): closing the tab would lose the edit,
  // so the browser asks first. Changes waiting in the outbox are kept, so they don't ask
  useEventListener(window, "beforeunload", (e) => failed.value && e.preventDefault());
  onBeforeRouteLeave(() => {
    knots.track(process());
  });

  const status = computed(() => {
    if (saving.value) return "Saving…";
    if (failed.value) return "Couldn't save";
    if (waiting.value) return "Saved on this device";
    return editedAt.value ? `Edited ${editedAgo.value}` : "";
  });

  return { doc, meta, attributes, savedTitle, status, save, process };
}
