import { ApiError } from "@/lib/FMK/api";
import {
  DEFAULT_META,
  metaOf,
  previewOf,
  seal,
  titleOf,
  type KnotAttributesData,
  type KnotCover,
  type KnotMeta,
} from "@/lib/FMK/crypto";
import { blobIdsOf, knotBlobIds, makeCover } from "@/lib/knotImages";
import { useKnotsStore } from "@/stores/knots";
import {
  isLocalId,
  newLocalId,
  useOutboxStore,
  type KnotAttributesWriteResult,
  type KnotBody,
} from "@/stores/outbox";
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
const TYPING_IDLE_MS = 2_000;
const AFTER_TYPING_MIN_GAP_MS = 5_000;

type KnotPayload = Omit<KnotBody, "revision">;

type KnotAttributesPayload = { data: string; data_iv: string };

/**
 * State of an existing knot, when opened in an editor.
 */
export type AutosaveInitial = {
  doc: Knot;
  knotKey: Uint8Array;
  /**
   * The knot's attributes row.
   *
   * It's `null` when the knot has no attributes yet.
   */
  meta: KnotMeta | null;
  /**
   * The knot card's cover image.
   *
   * If missing, its either `null` or left out.
   */
  cover?: KnotCover | null;
};

/**
 * Saves the knot open in the editor, encrypted, without a save button.
 *
 * Autosave logic:
 * 1. We save:
 *    + 2s after we stop typing
 *    + For touch-input devices, at most once every 5s
 *    + Every 10s, unless we are typing
 *    + On editor defocus
 *    + On window defous
 *    + On changed tabs
 *    + When leaving the page
 * 2. Opening a knot will not count as an edit. We only save when an actual change occurs.
 * 3. A new knot entry is created on first save with a POST request, when the knot is
 *    not blank. This is to prevent blank knots being added when we navigate to a fresh
 *    editor by mistake.
 * 4. If the knot already exists and we make later edits, we update with a PUT request.
 *    We do not do a blank check in this case.
 * 5. Then we save the knot attributes if they have been changed.
 * 6. Save operations will run in sequence, one at a time.
 *    On failure, we retry on the next save trigger.
 * 6. Knot updates are based on a `revision` (see `stores/sync.ts`).
 * 7. While `editable` is false (e.g. when the knot is being edited in another tab),
 *    we do not attempt to save.
 *
 * @param {Readonly<Ref<string | null>>} markdown The knot's Markdown (see `useKnotMarkdown`),
 *                                                `null` until the editor is ready
 * @param {MaybeComputedElementRef} container The editor's element,
 *                                            (a click outside it will trigger a save)
 * @param {AutosaveInitial} [initial] The knot being opened (not included if its a fresh knot)
 * @param {Readonly<Ref<boolean>>} [editable] `false` while the knot can't be edited here
 *                                            (defaults to `true`)
 * @returns The saved knot (`doc`), its editable `meta`, `status`, the title
 *   the server has (`savedTitle`), `process()` to save now, `idle()` (the save
 *   queue), `dirty` (unsaved edits), `conflict` and `keepMine()`
 */
export function useAutosave(
  markdown: Readonly<Ref<string | null>>,
  container: MaybeComputedElementRef,
  initial?: AutosaveInitial,
  editable: Readonly<Ref<boolean>> = ref(true),
) {
  const session = useSessionStore();
  const knots = useKnotsStore();

  /* Server-side doc, `null` for new knots until the first save */
  const doc = ref<Knot | null>(initial?.doc ?? null);

  /* Knot attributes */
  const meta = ref<KnotMeta>(metaOf(initial?.meta ?? { ...DEFAULT_META, order: Date.now() }));

  /* Knot card cover image */
  const cover = ref<KnotCover | null>(initial?.cover ?? null);
  const attributes = computed(
    (): KnotAttributesData => ({
      ...meta.value,
      title: titleOf(markdown.value ?? ""),
      preview: previewOf(markdown.value ?? ""),
      cover: cover.value,
    }),
  );

  /* The blobs (images and the cover) being used/referenced by the knot */
  const blobsOf = (md: string) => JSON.stringify(knotBlobIds(md, cover.value));

  const lastSavedBlobs = ref<string | null>(null);
  let attributesCreated = !!initial?.meta;

  /* Last saved attributes `revision`, `null` until first save */
  let attributesRevision: number | null = null;

  /**
   * Knot title (attribute) as confirmed by a successful save on the server.
   *
   * `null` until the first save.
   */
  const savedTitle = ref<string | null>(null);
  const lastSavedAttributes = ref<string | null>(null);

  /* Per-knot encryption key, either the existing one, or a fresh one for a new knot */
  const knotKey = initial?.knotKey ?? sodium.crypto_aead_xchacha20poly1305_ietf_keygen();

  const lastSaved = ref<string | null>(null);
  const saving = ref(false);
  const failed = ref(false);

  /* Whether the last save is waiting in the outbox (e.g. saving when offline) */
  const waiting = ref(false);

  /**
   * Another device has saved this knot after the `revision` this one is based on,
   * represented by a 409 Conflict status code. The server will respond back with
   * the other knot that our one conflicted with.
   *
   * Saving will pause until the user chooses a resolution strategy.
   */
  const conflict = ref<Knot | null>(null);
  const outbox = useOutboxStore();

  /* When the outbox is empty, clear the `waiting` flag */
  watch(
    () => outbox.count,
    (n) => n === 0 && (waiting.value = false),
  );

  /* When the knot made offline has received an actual ID provided by the server upon saving */
  watch(
    () => doc.value && outbox.renamed[doc.value.id],
    (knot) => knot && (doc.value = knot),
  );
  const editedAt = ref<Date | null>(null);
  const editedAgo = useTimeAgo(() => editedAt.value ?? new Date());

  /* Populate the last saved states once the editor is ready, also the last edited timestamp */
  watch(
    markdown,
    (md) => {
      if (md === null) return;
      if (lastSaved.value === null) {
        lastSaved.value = md;
        lastSavedAttributes.value = JSON.stringify(attributes.value);
        lastSavedBlobs.value = blobsOf(md);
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
      /* The image blobs and cover blob associated with the knot (must be saved first) */
      blob_ids: knotBlobIds(md, cover.value),
    };
  }

  function encryptAttributes(json: string): KnotAttributesPayload {
    if (!session.masterKey) throw new Error("No master key (not logged in)");
    const { data, iv } = seal(json, session.masterKey, "knot_attributes");
    return { data, data_iv: iv };
  }

  /**
   * Create a new knot with a local ID while offline.
   *
   * Does not queue an upload, just returns a plain knot object.
   *
   * @param {string} id Temporary local ID for the new knot
   * @param {KnotPayload} knot The data for the new knot
   * @returns {Knot} The local knot with the provided temporary ID
   */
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

  /**
   * Applies the saved knot to the store to keep it updated.
   *
   * @param {string} id The knot's ID
   * @param {Knot} savedKnot The knot data that was just saved
   */
  function syncStore(id: string, savedKnot: Knot) {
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
        doc: savedKnot,
        knotKey,
        meta: metaOf({ ...DEFAULT_META, ...a }),
        cover: a.cover ?? null,
      },
    });
  }

  /* Save queue, each job will do a redundancy check (see `save` below) */
  let queue = Promise.resolve();
  type SaveJob = {
    blobs: string;
    md: string;
    knot: KnotPayload;
    attrsJson: string;
    attrs: KnotAttributesPayload;
  };

  /**
   * Enqueues one save operation.
   *
   * When its turn comes, it first checks what still needs saving, since an
   * earlier job may have already covered it. Then it saves:
   *
   * 1. The knot, when its contents have changed, or when its a new knot.
   * 2. Then the attributes, when they have changed.
   *
   * Each of the responses we get after the save will have a `revision`, and we
   * need to apply this `revision` to the sync store. Then the index card for the
   * associated card, as well as the opened-knot cache entry, will be updated.
   *
   * @param {SaveJob} job What to save, i.e. the markdown and the encrypted knot and attributes
   * @returns {Promise<void>} The queue, resolved when this save is done.
   *                          If it fails, `failed` is set, so that we can
   *                          retry on the next trigger
   */
  function save(job: SaveJob): Promise<void> {
    queue = queue.then(async () => {
      const id0 = doc.value?.id;

      const knotDue =
        job.md !== lastSaved.value ||
        job.blobs !== lastSavedBlobs.value ||
        (!id0 && job.attrsJson !== lastSavedAttributes.value);
      if (!knotDue && attributesCreated && job.attrsJson === lastSavedAttributes.value) return;
      saving.value = true;
      try {
        let allSent = true;
        if (knotDue) {
          const knotId = id0 ?? newLocalId();
          const base = id0 && !isLocalId(id0) && doc.value?.revision;
          const res = await outbox.write<Knot>({
            kind: "knot",
            targetId: knotId,
            create: !id0,
            body: base ? { ...job.knot, revision: base } : job.knot,
          });
          if (res.sent) doc.value = res.response;
          else if (!id0) doc.value = localDoc(knotId, job.knot);
          allSent &&= res.sent;
          lastSaved.value = job.md;
          lastSavedBlobs.value = job.blobs;
        }
        const id = doc.value?.id;
        if (id && (!attributesCreated || job.attrsJson !== lastSavedAttributes.value)) {
          const res = await outbox.write<KnotAttributesWriteResult>({
            kind: "attrs",
            targetId: id,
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
        if (e instanceof ApiError && e.status === 409) {
          /* User needs to resolve the conflict */
          conflict.value = e.body as Knot;
        } else {
          console.error("[autosave] save failed", e);
          /* Need to retry on the next trigger */
          failed.value = true;
        }
      } finally {
        saving.value = false;
      }
    });
    return queue;
  }

  /**
   * Saves now if anything was changed.
   *
   * This is called by every save trigger, either by a timer, any Ctrl+S/Cmd+S, defocus, etc.
   *
   * This will skip if we have either a new blank knot, or the state was already saved.
   *
   * Otherwise, it will encrypt the knot's current markdown contents and its attributes,
   * then enqueues a save operation.
   *
   * Any calls made to this will reset the 10s save timer.
   *
   * @returns {Promise<void>} The save queue
   */
  function process(): Promise<void> {
    /* Reset the 10s save timer */
    restartTimer();

    /* Either it's being edited somewhere else, or if the user needs to resolve a conflict */
    if (!editable.value || conflict.value) return queue;

    const md = markdown.value;

    /* Editor not ready yet */
    if (md === null) return queue;

    /* Skip new blank knots (we can still empty out an existing knot) */
    if (!doc.value && !md.trim()) return queue;
    refreshCover(md);
    const attrsJson = JSON.stringify(attributes.value);
    const blobs = blobsOf(md);
    const upToDate =
      md === lastSaved.value &&
      attrsJson === lastSavedAttributes.value &&
      blobs === lastSavedBlobs.value;

    /* If we are already up-to-date, skip */
    if (upToDate && (attributesCreated || !doc.value)) return queue;
    try {
      return save({
        md,
        blobs,
        knot: encryptKnot(md),
        attrsJson,
        attrs: encryptAttributes(attrsJson),
      });
    } catch (e) {
      console.error("[autosave] couldn't encrypt the knot", e);
      /* Need to log in */
      failed.value = true;
      return queue;
    }
  }

  let covering = false;

  /* Error to show in case a cover could not be made from an image, no auto-retries */
  let coverFailed: string | null = null;

  /**
   * Creates a cover image from the first image in the knot, in the background.
   * Recreates the cover if the first image changes.
   *
   * Steps:
   * 1. We do nothing if the first image is still the cover's source,
   *    or if there is no image and no cover.
   * 2. We remove the cover if all images were removed.
   * 3. Otherwise we make a new thumbnail (see `makeCover`).
   *    The old cover will be dropped from the knot's blobs.
   * 4. Perform a save again, so that the new cover (with the knot's updated blob list)
   *    can be saved on the server.
   *
   * @param {string} md The knot's Markdown
   */
  function refreshCover(md: string) {
    const first = blobIdsOf(md)[0] ?? null;
    if (covering || first === (cover.value?.source ?? null)) return;
    if (!first) {
      cover.value = null;
      return;
    }
    if (first === coverFailed) return;
    covering = true;
    makeCover(first, blobIdsOf(md))
      .then((made) => {
        cover.value = made;
        coverFailed = null;
      })
      .catch((e) => {
        console.warn("[autosave] couldn't make the cover", e);
        coverFailed = first;
      })
      .finally(() => {
        covering = false;
        void process();
      });
  }

  const { pause, resume } = useIntervalFn(process, INTERVAL_MS);
  function restartTimer() {
    pause();
    resume();
  }

  /* Typing will pause the autosave clock */
  watch(markdown, () => pause());

  /**
   * Two seconds after the last edit was made, it saves at once, which also resets the 10s timer.
   * The save is debounced.
   */
  const saveAfterTyping = useThrottleFn(() => process(), AFTER_TYPING_MIN_GAP_MS, false, true);
  watchDebounced(
    markdown,
    () => {
      resume();
      saveAfterTyping();
    },
    { debounce: TYPING_IDLE_MS },
  );

  /* Manual save trigger (Ctrl+S/Cmd+S) */
  onKeyStroke(
    (e) => (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s",
    (e) => {
      e.preventDefault();
      process();
    },
  );

  /* Save triggers on defocus, page change and tab change */
  onClickOutside(container, () => process());
  useEventListener(window, "blur", () => process());
  useEventListener(
    document,
    "visibilitychange",
    () => document.visibilityState === "hidden" && process(),
  );
  useEventListener(window, "pagehide", () => process());

  /**
   * If the last save failed and there was a change pending, closing the tab would
   * lose the edit, so the browser will ask first. If the change is in the outbox,
   * the browser will not ask.
   */
  useEventListener(
    window,
    "beforeunload",
    (e) => (failed.value || conflict.value) && e.preventDefault(),
  );
  onBeforeRouteLeave(() => {
    knots.track(process());
  });

  const status = computed(() => {
    if (saving.value) return "Tying it up…";
    if (conflict.value) return "Not saved, tangled with another device";
    if (failed.value) return "Couldn't save, came loose";
    if (waiting.value) return "Tied on this device, will sync";
    return editedAt.value ? `Tied ${editedAgo.value}` : "";
  });

  /* Edits that were not saved yet (can be either the knot or the attributes) */
  const dirty = computed(
    () =>
      markdown.value !== null &&
      (markdown.value !== lastSaved.value ||
        JSON.stringify(attributes.value) !== lastSavedAttributes.value),
  );

  /**
   * Receive and apply knot attributes saved on another tab/device into the
   * current editor. Will respect the `revision`.
   *
   * If any unsaved attribute changes exist in the current editor, that
   * will take precedence, and will be saved as usual.
   *
   * @param {KnotMeta} saved The knot attributes row
   */
  function adoptMeta(saved: KnotMeta) {
    if (lastSavedAttributes.value === null) return;
    const last = JSON.parse(lastSavedAttributes.value) as KnotAttributesData;
    const same = (a: KnotMeta, b: KnotMeta) =>
      JSON.stringify(metaOf(a)) === JSON.stringify(metaOf(b));
    if (!same(meta.value, last) || same(saved, last)) return;
    meta.value = metaOf(saved);
    lastSavedAttributes.value = JSON.stringify({ ...last, ...metaOf(saved) });
  }

  /* Resolves once the saves are done */
  const idle = () => queue;

  /**
   * Saves the text from the current device over the other device's version if
   * the user chooses it during a conflict. This save will be based on the other
   * device's revision.
   *
   * @returns {Promise<void>} The save queue
   */
  function keepMine(): Promise<void> {
    const theirs = conflict.value;
    if (!theirs || !doc.value) return queue;
    doc.value = { ...doc.value, revision: theirs.revision };
    conflict.value = null;
    return process();
  }

  return {
    doc,
    meta,
    attributes,
    savedTitle,
    status,
    save,
    process,
    idle,
    dirty,
    conflict,
    keepMine,
    adoptMeta,
    cover,
  };
}
