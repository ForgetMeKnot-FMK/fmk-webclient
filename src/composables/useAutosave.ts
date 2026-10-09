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
import { useKnotsStore } from "@/stores/knots";
import { ApiError } from "@/lib/FMK/api";
import { blobIdsOf, knotBlobIds, makeCover } from "@/lib/knotImages";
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
const TYPING_IDLE_MS = 2_000; // a pause in typing this long saves at once (phones have no Ctrl+S)
const AFTER_TYPING_MIN_GAP_MS = 5_000; // at most one of those saves per this long

type KnotPayload = Omit<KnotBody, "revision">;

type KnotAttributesPayload = { data: string; data_iv: string };

// State of an existing knot, when the editor opens one
// meta is null when the knot has no attributes row yet
// cover: its card's cover, from the attributes (none: null or left out)
export type AutosaveInitial = {
  doc: Knot;
  knotKey: Uint8Array;
  meta: KnotMeta | null;
  cover?: KnotCover | null;
};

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
 * 5. Saves run one at a time. A failed save sets `status` to "Couldn't save, came loose",
 *    and the next trigger tries again.
 * 6. An update says which revision of the knot it is based on. If another
 *    device saved the knot since (409), saving stops, the local text stays,
 *    and `conflict` holds the other device's version: the editor asks what to
 *    keep (`keepMine`, or loading theirs).
 * 7. While `editable` is false (the knot is being edited in another tab),
 *    nothing is saved.
 *
 * @param {Readonly<Ref<string | null>>} markdown The knot's Markdown (see useKnotMarkdown); null
 *   until the editor is ready
 * @param {MaybeComputedElementRef} container The editor's element (a click outside it saves)
 * @param {AutosaveInitial} [initial] The knot being opened; none for a new knot
 * @param {Readonly<Ref<boolean>>} [editable] False while the knot can't be edited here (default: true)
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

  // Server-side doc; null for new knots until the first successful POST
  const doc = ref<Knot | null>(initial?.doc ?? null);

  // Attributes row: created (POST) once the knot exists, then updated (PUT)
  // A new knot goes on top of the index; after that, edits never change its position
  const meta = ref<KnotMeta>(metaOf(initial?.meta ?? { ...DEFAULT_META, order: Date.now() }));
  // Its card's cover: a thumbnail of its first image (see `refreshCover`)
  const cover = ref<KnotCover | null>(initial?.cover ?? null);
  const attributes = computed(
    (): KnotAttributesData => ({
      ...meta.value,
      title: titleOf(markdown.value ?? ""),
      preview: previewOf(markdown.value ?? ""),
      cover: cover.value,
    }),
  );
  // The blobs the knot uses (its images and its cover), as its saves list them
  const blobsOf = (md: string) => JSON.stringify(knotBlobIds(md, cover.value));
  const lastSavedBlobs = ref<string | null>(null);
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
  // Another device saved this knot after the version this one is based on (a 409): its version.
  // Saving stops until the user chooses (see the editor's banner)
  const conflict = ref<Knot | null>(null);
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
      // Its images and cover: the server keeps them while it lists them
      blob_ids: knotBlobIds(md, cover.value),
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
        cover: a.cover ?? null,
      },
    });
  }

  // Saves run one at a time; each checks for redundancy when it starts
  let queue = Promise.resolve();
  type SaveJob = {
    blobs: string;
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
        job.md !== lastSaved.value ||
        job.blobs !== lastSavedBlobs.value ||
        (!id0 && job.attrsJson !== lastSavedAttributes.value);
      if (!knotDue && attributesCreated && job.attrsJson === lastSavedAttributes.value) return;
      saving.value = true;
      try {
        let allSent = true;
        if (knotDue) {
          // New docs are created with POST; once we have an id, update with PUT. Offline, the
          // change waits in the outbox, and a new knot gets a local id until the server has it
          const knotId = id0 ?? newLocalId();
          // Based on the revision this device has (a knot made offline has none yet)
          const base = id0 && !isLocalId(id0) && doc.value?.revision;
          const res = await outbox.write<Knot>({
            kind: "knot",
            knotId,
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
        if (e instanceof ApiError && e.status === 409) {
          conflict.value = e.body as Knot; // another device saved first: the user chooses
        } else {
          console.error("[autosave] save failed", e);
          failed.value = true; // retried on the next trigger
        }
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
    if (!editable.value || conflict.value) return queue; // edited elsewhere, or waiting on a choice
    const md = markdown.value;
    if (md === null) return queue; // the editor isn't ready
    // A blank new knot is never created (an existing knot can still be emptied)
    if (!doc.value && !md.trim()) return queue;
    refreshCover(md);
    const attrsJson = JSON.stringify(attributes.value);
    const blobs = blobsOf(md);
    const upToDate =
      md === lastSaved.value &&
      attrsJson === lastSavedAttributes.value &&
      blobs === lastSavedBlobs.value;
    if (upToDate && (attributesCreated || !doc.value)) return queue; // nothing new: skip encrypting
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
      failed.value = true; // e.g. not logged in
      return queue;
    }
  }

  let covering = false;
  // The first image a cover couldn't be made from (offline, not kept here): not tried again
  let coverFailed: string | null = null;
  /**
   * Keeps the cover in step with the knot's first image, in the background.
   *
   * 1. The first image is still the cover's source (or there is no image and no
   *    cover): nothing to do.
   * 2. No image any more: no cover.
   * 3. Otherwise make a new thumbnail (`makeCover`). The old one drops out of the
   *    knot's blobs (the server deletes it later).
   * 4. Save again, so the new cover (and the knot's new blob list) reach the server.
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
  useEventListener(
    window,
    "beforeunload",
    (e) => (failed.value || conflict.value) && e.preventDefault(),
  );
  onBeforeRouteLeave(() => {
    knots.track(process());
  });

  const status = computed(() => {
    // The plain fact first, then the thread (see docs/plans/knot-motifs.md)
    if (saving.value) return "Tying it up…";
    if (conflict.value) return "Not saved, tangled with another device";
    if (failed.value) return "Couldn't save, came loose";
    if (waiting.value) return "Tied on this device, will sync";
    return editedAt.value ? `Tied ${editedAgo.value}` : "";
  });

  // Edits not saved yet (content or attributes)
  const dirty = computed(
    () =>
      markdown.value !== null &&
      (markdown.value !== lastSaved.value ||
        JSON.stringify(attributes.value) !== lastSavedAttributes.value),
  );

  /**
   * Takes attributes saved elsewhere (another tab or device changed the pin,
   * color, labels...: a sync brought them to the knot's card), so this editor
   * shows them, and doesn't save its old ones over them.
   *
   * Unsaved attribute changes made here win: they are saved as usual.
   *
   * Example: the index in another tab colors the knot "info". On the next
   * sync, this editor's card turns "info" too.
   *
   * @param {KnotMeta} saved The attributes as the server has them
   */
  function adoptMeta(saved: KnotMeta) {
    if (lastSavedAttributes.value === null) return;
    const last = JSON.parse(lastSavedAttributes.value) as KnotAttributesData;
    const same = (a: KnotMeta, b: KnotMeta) => JSON.stringify(metaOf(a)) === JSON.stringify(metaOf(b));
    if (!same(meta.value, last) || same(saved, last)) return;
    meta.value = metaOf(saved);
    lastSavedAttributes.value = JSON.stringify({ ...last, ...metaOf(saved) });
  }

  // Resolves once the saves already asked for are done
  const idle = () => queue;

  /**
   * After a conflict: save this device's text over the other device's version
   * (the user chose to). The save is based on their revision, so it goes
   * through.
   *
   * @returns {Promise<void>} The save queue
   */
  function keepMine() {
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
