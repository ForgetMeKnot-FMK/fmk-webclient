import { api, ApiError } from "@/lib/FMK/api";
import {
  decryptAttributes,
  decryptContent,
  DEFAULT_META,
  markTitle,
  metaOf,
  unwrapKnotKey,
} from "@/lib/FMK/crypto";
import { useKnotsStore } from "@/stores/knots";
import { useSessionStore } from "@/stores/session";
import { useSyncStore } from "@/stores/sync";
import { useToastsStore } from "@/stores/toasts";
import { useUploadsStore } from "@/stores/uploads";
import type { Knot } from "@/types/globals";
import { useEventListener, useOnline } from "@vueuse/core";
import Dexie, { type EntityTable } from "dexie";
import { defineStore } from "pinia";
import { v4 as uuidv4 } from "uuid";
import { ref } from "vue";

/**
 * Encrypted fields in a knot, used to send to the server
 *
 * Here, `revision` (for updates) indicates which revision this version is based on.
 * In case another device has saved since this revision, the server will refuse this
 * request with a 409.
 */
export type KnotBody = {
  encrypted_content: string;
  encrypted_content_iv: string;
  wrapped_knot_key: string;
  wrapped_knot_key_iv: string;
  encrypted_title: string;
  encrypted_title_iv: string;
  revision?: number;
  /* IDs for the image blobs used for this knot */
  blob_ids?: string[];
};

/**
 * Represents a new image blob to be sent to the server
 *
 * Contains:
 * + Encrypted bytes for the blob
 * + Wrapped key for the blob
 * + The SHA-256 of the blob bytes
 * + Deduplication tag
 */
export type BlobBody = {
  data: Uint8Array;
  wrapped_key: string;
  wrapped_key_iv: string;
  sha256: string;
  tag?: string;
};

/**
 * Represents a write entry, to be sent to the server, in transit.
 *
 * Contains:
 * + Sequence numbering (to maintain the order of operations)
 * + Kind of entry (can be "knot", "attrs", "delete", or "blob")
 * + `targetId`: the ID of the knot/blob the operation is for.
 * + Encrypted body of the write operation (needs the IV too)
 * + Whether the operation is a "create" operation, i.e. server needs to create an entity
 */
export type OutboxEntry =
  | { seq?: number; kind: "knot"; targetId: string; create: boolean; body: KnotBody }
  | {
      seq?: number;
      kind: "attrs";
      targetId: string;
      create: boolean;
      body: { data: string; data_iv: string };
    }
  | { seq?: number; kind: "delete"; targetId: string }
  | { seq?: number; kind: "blob"; targetId: string; body: BlobBody };

/**
 * What the server responds with, when a write operation is made for a knot
 *
 * The server sends back only what it made, i.e. the ID, the revision and the dates.
 * It does not send the encrypted fields, as we already have them here (see `send`).
 */
export type KnotWriteResult = {
  id: string;
  revision: number;
  created_at: string;
  updated_at: string;
};
export type KnotAttributesWriteResult = { knot_id: string; revision: number; updated_at: string };

/**
 * Results for the `write` operation
 *
 * Contains the response from the server when the request went through.
 */
export type WriteResult<T> = { sent: true; response: T } | { sent: false };

/**
 * Local (temporary) IDs are assigned to knots which are created offline.
 *
 * These IDs have a `local-` prefix to their IDs, followed by a UUID.
 */
const LOCAL_PREFIX = "local-";
export const isLocalId = (id: string) => id.startsWith(LOCAL_PREFIX);
export const newLocalId = () => LOCAL_PREFIX + uuidv4();

/**
 * Save operations running as the page closes.
 *
 * This allows them to finish up.
 */
const KEEPALIVE = { keepalive: true };

/**
 * IndexedDB usage via Dexie
 */
class OutboxDb extends Dexie {
  entries!: EntityTable<OutboxEntry, "seq">;
  constructor() {
    super("fmk-outbox");
    this.version(1).stores({ entries: "++seq, targetId" });
  }
}
const db = new OutboxDb();

/**
 * Whether a failed request should be retried later
 *
 * Yes when:
 * + The request fails to reach the server (offline when fetch throws a `TypeError`)
 * + The server cannot handle the request right now. Cases:
 *    - Request timeout (408)
 *    - Too many requests (429)
 *    - Some server error (5xx)
 * + The session has ended (401, Unauthorized). It will wait for the next login.
 *
 * Any other error would mean that the server refused it for a reason,
 * and will refuse retries too, so we do not retry.
 */
const isTemporary = (e: unknown) =>
  e instanceof TypeError ||
  (e instanceof ApiError &&
    (e.status === 401 || e.status === 408 || e.status === 429 || e.status >= 500));

/**
 * Pending writes to the server, while the device is offline.
 * They are stored (encrypted) in IndexedDB for persistence.
 *
 * 1. A `write` sends a change at once when nothing is pending.
 *    If the server can't be reached, the change is queued instead.
 * 2. While anything is waiting, new changes are queued.
 *    Changes to the same knot are merged. i.e. only the latest is sent.
 * 3. The queue is sent when either:
 *    + The browser is back online
 *    + Before every sync pull
 *    + After `queue`, or a `write` while other changes are pending
 *    A change the server refuses (for example a knot deleted on another device) is dropped.
 *    Sending it again would get the same refusal, and the queue is sent in order,
 *    so it would block every change behind it.
 *    An edit refused because another device saved first (409) is kept as a copy (see `keepBoth`).
 * 4. A knot made offline uses a local ID.
 *    When the server creates it, the queue, the index card and an open
 *    editor switch to the actual ID provided by the server (see `renamed`).
 *
 * Example case:
 *
 * While offline, a new knot is created and then pinned.
 *
 * The queue contains:
 * 1. The creation operation for the new knot
 * 2. Knot attribute change operation, as the knot was pinned.
 *
 * When back online:
 * 1. The create is sent first
 * 2. The attributes go to the knot's new ID. Here, the queue item
 *    for the attribute change request needs the local knot ID replaced
 *    with the actual ID.
 */
export const useOutboxStore = defineStore("outbox", () => {
  const online = useOnline();
  const session = useSessionStore();

  /* Number of pending changes */
  const count = ref(0);
  /* Mapping between the local ID and the knot created by the server */
  const renamed = ref<Record<string, Knot>>({});
  /* Sequence number for the entry that is currently being sent */
  let sendingSeq: number | null = null;

  /**
   * Knots with a pending edit, but another device overtook it.
   *
   * If such a case occurs, the current editoloads the other device's version of the knot.r opens the created copy of the knot.
   *
   * + `knotId`: the knot the edit was for
   * + `copyId`: the ID of the copy made from the pending edit (see `keepBoth`)
   */
  const conflicts = ref<{ knotId: string; copyId: string }[]>([]);

  async function refreshCount() {
    count.value = await db.entries.count().catch(() => 0);
  }
  void refreshCount();

  /**
   * Adds a new change to the queue, or merges it into an existing item in the queue.
   *
   * 1. A knot ID that the server has replaced since is mapped to the new ID.
   * 2. A delete drops every pending change of that knot.
   *    A knot that only exists here needs no delete at all.
   *    i.e. If a knot only exists in the queue and nowhere else, any delete operation
   *    added here will only need to erase the knot's existence from the queue.
   * 3. A knot or attributes change replaces the pending one of the same kind
   *    for that knot. This will also use the existing queue item's:
   *    + Sequence number
   *    + Whether it's a `create` operation
   *
   * @param {OutboxEntry} entry The change
   * @returns {Promise<number | null>} The entry's place in the queue (null when nothing added)
   */
  async function enqueue(entry: OutboxEntry): Promise<number | null> {
    const real = renamed.value[entry.targetId];
    if (real) entry = { ...entry, targetId: real.id, ...("create" in entry && { create: false }) };
    const seq = await db.transaction("rw", db.entries, async () => {
      const waiting = await db.entries.where("targetId").equals(entry.targetId).toArray();
      if (entry.kind === "delete") {
        await db.entries.bulkDelete(waiting.map((e) => e.seq!).filter((s) => s !== sendingSeq));
        return isLocalId(entry.targetId) ? null : await db.entries.add(entry);
      }
      const same = waiting.find((e) => e.kind === entry.kind && e.seq !== sendingSeq);
      if (!same) return await db.entries.add(entry);
      await db.entries.put({ ...same, body: entry.body } as OutboxEntry);
      return same.seq!;
    });
    await refreshCount();
    return seq ?? null;
  }

  /**
   * Replaces the ID for a knot when an offline knot's local ID needs to be replaced
   * by the actual knot ID provided by the server.
   */
  async function rename(localId: string, knot: Knot) {
    if (!isLocalId(localId)) return;
    try {
      await db.entries.where("targetId").equals(localId).modify({ targetId: knot.id });
    } catch {
      /* Storage is blocked, nothing to do */
    }
    renamed.value = { ...renamed.value, [localId]: knot };
    useKnotsStore().rename(localId, knot);
  }

  /**
   * Sends one change to the server, and applies the answer/response.
   *
   * @param {OutboxEntry} e The change
   * @returns {Promise<unknown>} The server's response
   * @throws {Error} When the request fails
   */
  async function send(e: OutboxEntry): Promise<unknown> {
    const sync = useSyncStore();
    if (e.kind === "blob") return sendBlob(e.targetId, e.body);
    if (e.kind === "knot") {
      const result = e.create
        ? await api.post<KnotWriteResult>("/knot", e.body, KEEPALIVE)
        : await api.put<KnotWriteResult>(`/knot/${e.targetId}`, e.body, KEEPALIVE);
      /**
       * From the server's response, we take the ID, revision and dates.
       * The rest of the fields are just what we had sent.
       */
      const knot = { ...e.body, owner_id: "", key_version: 1, ...result } as Knot;
      if (e.create) await rename(e.targetId, knot);
      sync.noteRevision(knot.revision);
      return knot;
    }
    if (e.kind === "attrs") {
      const path = `/knot/${e.targetId}/attr`;
      let row: KnotAttributesWriteResult;
      try {
        row = e.create
          ? await api.post<KnotAttributesWriteResult>(path, e.body, KEEPALIVE)
          : await api.put<KnotAttributesWriteResult>(path, e.body, KEEPALIVE);
      } catch (err) {
        /**
         * In case a previous `create` operation had actually made it through
         * to the server, our `create` operation will fail, so we do an `update` instead.
         */
        if (!(e.create && err instanceof ApiError && err.status === 409)) throw err;
        row = await api.put<KnotAttributesWriteResult>(path, e.body, KEEPALIVE);
      }
      const card = useKnotsStore().cards.find((c) => c.id === e.targetId);
      if (card) card.revision = Math.max(card.revision, row.revision);
      sync.noteRevision(row.revision);
      return row;
    }
    const res = await api.delete<{ revision: number }>(`/knot/${e.targetId}`);
    sync.noteRevision(res.revision);
    return res;
  }

  /**
   * Conflict resolution: Keep both
   *
   * Why:
   * 1. Current editor has pending changes, but during this time, another device
   *    has saved the knot. We will receive a 409 (Conflict) on our change.
   * 2. For cases like this, we always keep both knots, for preservation.
   *
   * Steps:
   * 1. Decrypt the pending edit text (it should have the wrapped knot key in the queue item).
   * 2. Make a new knot of it, with " [COPY]" after its title, and the original's metadata.
   * 3. Show some feedback to the UI (e.g. a toast), and tell the open editor (`conflicts`).
   *
   * Example case:
   * 1. While offline, a phone edits "Groceries"
   * 2. The same account on a laptop edits it too
   * 3. When back online, "Groceries" will have the laptop's text
   *    and "Groceries [COPY]" will have the phone's text.
   *
   * Note: An alternative to this would be to ask the user how they want to resolve
   * the conflict. But that is not yet implemented, and is not a priority for now.
   *
   * @param {OutboxEntry & { kind: "knot" }} e The refused entry
   * @returns {Promise<void>} Resolves once the copy is made (or queued)
   */
  async function keepBoth(e: OutboxEntry & { kind: "knot" }): Promise<void> {
    const key = session.masterKey;
    if (!key) return;
    try {
      const md = decryptContent(e.body, unwrapKnotKey(e.body, key));
      const card = useKnotsStore().cards.find((c) => c.id === e.targetId);
      const meta = card ? metaOf(card) : { ...DEFAULT_META, order: Date.now() };
      const copyId = await useKnotsStore().createKnot(
        markTitle(md, " [COPY]"),
        meta,
        card?.cover ?? null,
      );
      conflicts.value = [...conflicts.value, { knotId: e.targetId, copyId }];
      useToastsStore().info(
        "A knot changed on another device while you had changes pending. " +
          "Your version will be kept as a copy.",
      );
    } catch (err) {
      console.warn("[outbox] couldn't keep the overtaken edit", e, err);
    }
  }

  /**
   * Uploads a blob to the server.
   *
   * Note: If the server has another blob with its deduplication tag
   * i.e. the same file, uploaded at the same moment from elsewhere,
   * it is uploaded again without the tag.
   * This is because knots already point to this blob's ID, so it must be uploaded anyway.
   *
   * @param {string} id The blob's ID
   * @param {BlobBody} body The encrypted bytes and their details
   * @returns {Promise<unknown>} The server's answer
   * @throws {Error} When the upload fails
   */
  async function sendBlob(id: string, body: BlobBody): Promise<unknown> {
    const headers: Record<string, string> = {
      "X-Blob-Key": body.wrapped_key,
      "X-Blob-Key-Iv": body.wrapped_key_iv,
      "X-Blob-Sha256": body.sha256,
    };
    const uploads = useUploadsStore();
    const put = (h: Record<string, string>) =>
      api.putBytes(`/blob/${id}`, body.data, h, (f) => uploads.set(id, f));

    /* Initialize upload at 0% */
    uploads.set(id, 0);

    try {
      if (!body.tag) return await put(headers);
      try {
        return await put({ ...headers, "X-Blob-Tag": body.tag });
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409)) throw err;
        return await put(headers);
      }
    } finally {
      /* Either it has been sent, or we need to wait for the next attempt */
      uploads.done(id);
    }
  }

  let flushing: Promise<void> | null = null;

  /* Maps the queue positions to their `write` operation answers */
  const answers = new Map<number, unknown>();

  /**
   * Sends the pending changes, oldest first.
   *
   * It stops at the first one that can't be sent yet (offline/server unreachable).
   * This change stays in the queue, and modifications to it are merged into this
   * queue entry.
   *
   * A change request that the server refuses will be dropped entirely.
   * Any overtaken edit (409, Conflict) will result in a copy being saved.
   * (see `keepBoth`)
   *
   * @returns {Promise<void>} Resolves when it stops
   */
  function flush(): Promise<void> {
    /**
     * For overtaken edits, they are kept as copies once the flush is complete.
     * Making a knot goes through the outbox too, and would wait for this flush.
     */
    const overtaken: (OutboxEntry & { kind: "knot" })[] = [];
    flushing ??= (async () => {
      try {
        while (session.isLoggedIn) {
          const entry = await db.entries.orderBy("seq").first();
          if (!entry) break;
          sendingSeq = entry.seq!;
          try {
            answers.set(entry.seq!, await send(entry));
          } catch (e) {
            if (isTemporary(e)) break;
            if (entry.kind === "knot" && e instanceof ApiError && e.status === 409)
              overtaken.push(entry);
            else console.warn("[outbox] the server refused a change; dropped", entry, e);
          } finally {
            sendingSeq = null;
          }
          await db.entries.delete(entry.seq!);
        }
      } catch {
        /* Storage failed, we need to try again later */
      } finally {
        await refreshCount();
        flushing = null;
      }
      for (const e of overtaken) await keepBoth(e);
    })();
    return flushing;
  }

  /**
   * Sends a change to the server immediately, or queues it.
   *
   * Steps:
   * 1. If there is nothing pending, and it's NOT a knot that only exists in the queue,
   *    we send it at once.
   *    If the server can't be reached, we queue it.
   * 2. Otherwise, we queue it behind the others and send the queue.
   *
   * @param {OutboxEntry} entry The pending change
   * @returns {Promise<WriteResult<T>>} The server's answer, or `sent: false` when it waits
   * @throws {Error} When the server refuses a change request sent at once
   *                 (i.e. it was not queued). A queued change that is refused
   *                 will just be dropped instead.
   */
  async function write<T>(entry: OutboxEntry): Promise<WriteResult<T>> {
    /**
     * When a new knot is being created,
     * its local ID is not being used anywhere else,
     * so we can immediately send out this `create` request.
     */
    const fresh = entry.kind === "knot" && entry.create;
    if (
      count.value === 0 &&
      (fresh || !isLocalId(entry.targetId)) &&
      !renamed.value[entry.targetId]
    ) {
      try {
        return { sent: true, response: (await send(entry)) as T };
      } catch (e) {
        if (!isTemporary(e)) throw e;
      }
      await enqueue(entry);
      return { sent: false };
    }
    const seq = await enqueue(entry);
    await flush();
    if (seq !== null && answers.has(seq)) {
      const response = answers.get(seq) as T;
      answers.delete(seq);
      return { sent: true, response };
    }
    return { sent: false };
  }

  /**
   * Queues a change, then starts processing the queue.
   *
   * For blobs:
   * A knot save made after a blob creation needs to be queued behind
   * the blob change, so the server can have the image before a knot can reference it.
   *
   * @param {OutboxEntry} entry The change
   * @returns {Promise<void>} Resolves once it is queued
   */
  async function queue(entry: OutboxEntry): Promise<void> {
    await enqueue(entry);
    void flush();
  }

  /**
   * After a restart, shows the changes that are still pending.
   *
   * Changes to show:
   * + Pending attribute changes make the attributes show up on the cards
   * + Cards are made for knots created offline
   * + For pending deletions, the (deleted) knots are removed
   */
  async function applyWaiting() {
    const knots = useKnotsStore();
    const key = useSessionStore().masterKey;
    const entries = await db.entries
      .orderBy("seq")
      .toArray()
      .catch(() => []);
    for (const e of entries) {
      if (e.kind === "delete") {
        knots.applySync(
          {
            revision: 0,
            knot_attributes: [],
            knots: [],
            deleted: [e.targetId],
            user_attributes: null,
          },
          false,
        );
      } else if (e.kind === "attrs" && key) {
        const now = new Date().toISOString();
        const row = {
          knot_id: e.targetId,
          owner_id: "",
          ...e.body,
          key_version: 1,
          revision: 0,
          updated_at: now,
        };
        try {
          knots.upsertCard({
            ...decryptAttributes(row, key),
            id: e.targetId,
            updatedAt: Date.now(),
          });
        } catch {
          /*  Not readable with this key, so we leave it to the server */
        }
      }
    }
  }

  /**
   * The knot as it sits in the queue
   *
   * It can either be:
   * + Created offline (before the server creates an entry for it)
   * + Edited offline (newer than the server's copy)
   *
   * @param {string} id The knot's ID (a local ID, or the server's actual ID)
   * @returns {Promise<Knot>} The knot, from its pending create or edit
   * @throws {Error} When it is not pending
   */
  async function localKnot(id: string): Promise<Knot> {
    const entry = await db.entries
      .where("targetId")
      .equals(id)
      .filter((e) => e.kind === "knot")
      .first();
    if (!entry || entry.kind !== "knot") throw new Error(`No pending knot ${id}`);
    const now = new Date().toISOString();
    return {
      ...entry.body,
      id,
      owner_id: "",
      key_version: 1,
      /**
       * If it is an edit of a knot the server already has,
       *  we use a revision, i.e. which revision the entry is based on
       */
      revision: entry.body.revision ?? 0,
      created_at: now,
      updated_at: now,
    } as Knot;
  }

  /* After logout, any pending changes MUST NOT be sent under another account */
  async function clear() {
    await db.entries.clear().catch(() => {});
    renamed.value = {};
    conflicts.value = [];
    answers.clear();
    await refreshCount();
  }

  useEventListener(window, "online", () => void flush());

  return {
    online,
    count,
    renamed,
    conflicts,
    write,
    queue,
    flush,
    applyWaiting,
    localKnot,
    clear,
  };
});
