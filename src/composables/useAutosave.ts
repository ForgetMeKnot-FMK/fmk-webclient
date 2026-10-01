import { FMK } from "@/lib/FMK";
import { useSessionStore } from "@/stores/session";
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

const SAVE_URL = "http://localhost:8000/api/v1/knot";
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

// XChaCha20-Poly1305 with a random nonce; `ad` binds the ciphertext to its field
function seal(plain: string | Uint8Array, key: Uint8Array, ad: string) {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const data = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, nonce, key);
  return { data: FMK.b64enc(data), iv: FMK.b64enc(nonce) };
}

const lines = (md: string) => md.split("\n").filter((l) => l.trim());
// Title = first non-empty line, without heading markers
const titleOf = (md: string) => (lines(md)[0] ?? "").replace(/^#+\s*/, "").slice(0, 200);
// Preview = the text after the title, for list cards
const previewOf = (md: string) => lines(md).slice(1).join("\n").slice(0, 300);

// User-controlled attributes (UI comes later)
export type KnotMeta = {
  color: string | null;
  pinned: boolean;
  pinOrder: number | null;
};

// Client-only JSON, encrypted under the master key into knot_attributes.data
export type KnotAttributesData = KnotMeta & { title: string; preview: string };

type KnotAttributesPayload = { data: string; data_iv: string };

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

  // Server-side doc; null until the first successful POST. Fresh on every mount.
  const doc = ref<Knot | null>(null);

  // Attributes row: created (POST) once the knot exists, then updated (PUT)
  const meta = ref<KnotMeta>({ color: null, pinned: false, pinOrder: null });
  const attributes = computed(
    (): KnotAttributesData => ({
      ...meta.value,
      title: titleOf(markdown.value),
      preview: previewOf(markdown.value),
    }),
  );
  let attributesCreated = false;
  const lastSavedAttributes = ref<string | null>(null);

  // Per-doc encryption key: fresh on every mount, like the doc itself
  const knotKey = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();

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

  async function send(url: string, method: "POST" | "PUT", payload: unknown) {
    const res = await fetch(url, {
      method,
      // let the request finish if the page closes
      keepalive: true,
      headers: { "Content-Type": "application/json", ...session.authHeaders },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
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
          // New docs are created with POST; once we have an id, update with PUT
          const res = await send(
            id0 ? `${SAVE_URL}/${id0}` : SAVE_URL,
            id0 ? "PUT" : "POST",
            job.knot,
          );
          if (!id0) doc.value = (await res.json()) as Knot; // creation returns the doc with its id
          lastSaved.value = job.md;
        }
        const id = doc.value?.id;
        if (id && (!attributesCreated || job.attrsJson !== lastSavedAttributes.value)) {
          await send(`${SAVE_URL}/${id}/attr`, attributesCreated ? "PUT" : "POST", job.attrs);
          attributesCreated = true;
          lastSavedAttributes.value = job.attrsJson;
        }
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
    const md = markdown.value;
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
    process();
  });

  const status = computed(() => {
    if (saving.value) return "Saving…";
    if (failed.value) return "Couldn't save";
    return editedAt.value ? `Edited ${editedAgo.value}` : "";
  });

  return { doc, meta, attributes, markdown, status, save, process };
}
