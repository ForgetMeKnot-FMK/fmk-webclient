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

// A knot's encrypted fields, for POST / PUT /knot. `revision` (updates only): the knot's
// revision this version is based on; the server refuses it (409) if another device saved since
export type KnotBody = {
  encrypted_content: string;
  encrypted_content_iv: string;
  wrapped_knot_key: string;
  wrapped_knot_key_iv: string;
  encrypted_title: string;
  encrypted_title_iv: string;
  revision?: number;
  // The blobs (images) the knot uses, each once (the server links them; see the images plan)
  blob_ids?: string[];
};

// A new blob (image) for PUT /blob/:id: the encrypted bytes, its wrapped key, the SHA-256 of
// the bytes and, when it was looked up first, its dedup tag (all base64 but the bytes)
export type BlobBody = {
  data: Uint8Array;
  wrapped_key: string;
  wrapped_key_iv: string;
  sha256: string;
  tag?: string;
};

// A write to the server that may have to wait. Bodies are already encrypted
export type OutboxEntry =
  | { seq?: number; kind: "knot"; knotId: string; create: boolean; body: KnotBody }
  | {
      seq?: number;
      kind: "attrs";
      knotId: string;
      create: boolean;
      body: { data: string; data_iv: string };
    }
  | { seq?: number; kind: "delete"; knotId: string }
  // `knotId` is the blob's id here (the queue is indexed by it)
  | { seq?: number; kind: "blob"; knotId: string; body: BlobBody };

// The server's answers to writes: only what the client doesn't already have
export type KnotWriteResult = {
  id: string;
  revision: number;
  created_at: string;
  updated_at: string;
};
export type KnotAttributesWriteResult = { knot_id: string; revision: number; updated_at: string };

// What `write` did: sent (with the server's answer), or queued until the server can be reached
export type WriteResult<T> = { sent: true; response: T } | { sent: false };

const LOCAL_PREFIX = "local-";
// Ids for knots made while offline, until the server gives them a real one
export const isLocalId = (id: string) => id.startsWith(LOCAL_PREFIX);
export const newLocalId = () => LOCAL_PREFIX + uuidv4(); // uuid: works on plain-HTTP pages too

// Saves may run as the page closes: let them finish
const KEEPALIVE = { keepalive: true };

class OutboxDb extends Dexie {
  entries!: EntityTable<OutboxEntry, "seq">;
  constructor() {
    super("fmk-outbox");
    this.version(1).stores({ entries: "++seq, knotId" });
  }
}
const db = new OutboxDb();

// The request failed before reaching the server (offline: fetch throws a TypeError), or the
// server can't take it now. Anything else (a bug, blocked storage) is not worth retrying
const isTemporary = (e: unknown) =>
  e instanceof TypeError ||
  (e instanceof ApiError &&
    (e.status === 401 || e.status === 408 || e.status === 429 || e.status >= 500));

/**
 * Writes to the server that wait while the device is offline. They are kept in
 * IndexedDB (Dexie, still encrypted), so they also survive a reload.
 *
 * 1. `write` sends a change at once when nothing is waiting. If the server
 *    can't be reached, the change is queued instead.
 * 2. While anything is waiting, new changes are queued behind it, so the
 *    server gets them in order. Changes to the same knot are merged: only
 *    the latest is sent.
 * 3. The queue is sent when the browser is back online, and before every
 *    sync pull. A change the server refuses (for example a knot deleted on
 *    another device) is dropped.
 * 4. A knot made offline has a local id. When the server creates it, the
 *    queue, the index card and an open editor switch to the server's id
 *    (`renamed`).
 *
 * Example: offline, a new knot is typed and then pinned. The queue holds its
 * create and its attributes. Back online, the create is sent first, and the
 * attributes go to the knot's new id.
 */
export const useOutboxStore = defineStore("outbox", () => {
  const online = useOnline();
  const session = useSessionStore();

  // How many changes are waiting
  const count = ref(0);
  // Local id → the knot the server created for it
  const renamed = ref<Record<string, Knot>>({});
  // The entry being sent: a change merged into it now would be lost when it is removed
  let sendingSeq: number | null = null;
  // Knots whose waiting edit another device overtook: the edit was kept as a copy (`copyId`).
  // An editor open on such a knot loads the other device's version
  const conflicts = ref<{ knotId: string; copyId: string }[]>([]);

  async function refreshCount() {
    count.value = await db.entries.count().catch(() => 0);
  }
  void refreshCount();

  /**
   * Adds a change to the queue, or merges it into a waiting one.
   *
   * 1. A knot id that the server has replaced since is mapped to the new id.
   * 2. A delete drops every waiting change of that knot. A knot that only
   *    exists here needs no delete at all.
   * 3. A knot or attributes change replaces the waiting one of the same kind
   *    for that knot (keeping its place, and whether it creates).
   *
   * @param {OutboxEntry} entry The change
   * @returns {Promise<number | null>} The entry's place in the queue (null when nothing was added)
   */
  async function enqueue(entry: OutboxEntry): Promise<number | null> {
    const real = renamed.value[entry.knotId];
    if (real) entry = { ...entry, knotId: real.id, ...("create" in entry && { create: false }) };
    const seq = await db.transaction("rw", db.entries, async () => {
      const waiting = await db.entries.where("knotId").equals(entry.knotId).toArray();
      if (entry.kind === "delete") {
        await db.entries.bulkDelete(waiting.map((e) => e.seq!).filter((s) => s !== sendingSeq));
        return isLocalId(entry.knotId) ? null : await db.entries.add(entry);
      }
      const same = waiting.find((e) => e.kind === entry.kind && e.seq !== sendingSeq);
      if (!same) return await db.entries.add(entry);
      await db.entries.put({ ...same, body: entry.body } as OutboxEntry);
      return same.seq!;
    });
    await refreshCount();
    return seq ?? null;
  }

  // The server made a knot that only existed here: use its id from now on
  async function rename(localId: string, knot: Knot) {
    if (!isLocalId(localId)) return;
    try {
      await db.entries.where("knotId").equals(localId).modify({ knotId: knot.id });
    } catch {
      // Storage blocked: nothing can be waiting, so there's nothing to update
    }
    renamed.value = { ...renamed.value, [localId]: knot };
    useKnotsStore().rename(localId, knot);
  }

  /**
   * Sends one change, and applies the answer.
   *
   * @param {OutboxEntry} e The change
   * @returns {Promise<unknown>} The server's answer
   * @throws {Error} When the request fails
   */
  async function send(e: OutboxEntry): Promise<unknown> {
    const sync = useSyncStore();
    if (e.kind === "blob") return sendBlob(e.knotId, e.body);
    if (e.kind === "knot") {
      const result = e.create
        ? await api.post<KnotWriteResult>("/knot", e.body, KEEPALIVE)
        : await api.put<KnotWriteResult>(`/knot/${e.knotId}`, e.body, KEEPALIVE);
      // The server answers with the id, revision and dates only: the rest is what was sent
      const knot = { ...e.body, owner_id: "", key_version: 1, ...result } as Knot;
      if (e.create) await rename(e.knotId, knot);
      sync.noteRevision(knot.revision);
      return knot;
    }
    if (e.kind === "attrs") {
      const path = `/knot/${e.knotId}/attr`;
      let row: KnotAttributesWriteResult;
      try {
        row = e.create
          ? await api.post<KnotAttributesWriteResult>(path, e.body, KEEPALIVE)
          : await api.put<KnotAttributesWriteResult>(path, e.body, KEEPALIVE);
      } catch (err) {
        // Created already (an earlier try reached the server): update it instead
        if (!(e.create && err instanceof ApiError && err.status === 409)) throw err;
        row = await api.put<KnotAttributesWriteResult>(path, e.body, KEEPALIVE);
      }
      const card = useKnotsStore().cards.find((c) => c.id === e.knotId);
      if (card) card.revision = Math.max(card.revision, row.revision);
      sync.noteRevision(row.revision);
      return row;
    }
    const res = await api.delete<{ revision: number }>(`/knot/${e.knotId}`);
    sync.noteRevision(res.revision);
    return res;
  }

  /**
   * A waiting knot edit the server refused because another device saved the
   * knot first (409): nothing is lost, the waiting text becomes a new knot.
   *
   * 1. Decrypt the waiting text (its knot key is in the entry, wrapped).
   * 2. Make a new knot of it, with " [COPY]" after its title, and the
   *    original's order, category, labels and tags.
   * 3. Say so (a toast), and tell an open editor (`conflicts`).
   *
   * Example: offline, a phone edits "Groceries"; a laptop edits it too. Back
   * online, "Groceries" has the laptop's text, and "Groceries [COPY]" the
   * phone's.
   *
   * @param {OutboxEntry & { kind: "knot" }} e The refused entry
   * @returns {Promise<void>} Resolves once the copy is made (or queued)
   */
  async function keepBoth(e: OutboxEntry & { kind: "knot" }) {
    const key = session.masterKey;
    if (!key) return;
    try {
      const md = decryptContent(e.body, unwrapKnotKey(e.body, key));
      const card = useKnotsStore().cards.find((c) => c.id === e.knotId);
      const meta = card ? metaOf(card) : { ...DEFAULT_META, order: Date.now() };
      const copyId = await useKnotsStore().createKnot(
        markTitle(md, " [COPY]"),
        meta,
        card?.cover ?? null,
      );
      conflicts.value = [...conflicts.value, { knotId: e.knotId, copyId }];
      useToastsStore().info(
        "A knot changed on another device while yours waited. Your version is kept as a copy.",
      );
    } catch (err) {
      console.warn("[outbox] couldn't keep the overtaken edit", e, err);
    }
  }

  /**
   * Uploads a blob, with its progress in the uploads store. If the server has another blob
   * with its tag (the same file, uploaded at the same moment from elsewhere), it is uploaded
   * again without the tag: knots already point to this id, so it must exist.
   *
   * @param {string} id The blob's id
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
      uploads.done(id); // sent, or waiting for the next try
    }
  }

  let flushing: Promise<void> | null = null;
  // Answers for queued changes that `write` is waiting on, by place in the queue
  const answers = new Map<number, unknown>();

  /**
   * Sends the waiting changes, oldest first. It stops at the first one that
   * can't be sent yet (offline, or the server is down) and keeps it. Calls
   * made while it runs share it.
   *
   * @returns {Promise<void>} Resolves when it stops
   */
  function flush(): Promise<void> {
    // Overtaken edits, kept as copies once the flush is done (making a knot goes through the
    // outbox too, and would wait for this flush)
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
            if (entry.kind === "knot" && e instanceof ApiError && e.status === 409) overtaken.push(entry);
            else console.warn("[outbox] the server refused a change; dropped", entry, e);
          } finally {
            sendingSeq = null;
          }
          await db.entries.delete(entry.seq!);
        }
      } catch {
        // Storage failed: try again later
      } finally {
        await refreshCount();
        flushing = null;
      }
      for (const e of overtaken) await keepBoth(e);
    })();
    return flushing;
  }

  /**
   * Sends a change to the server now, or queues it.
   *
   * 1. Nothing waiting, and not a knot that only exists here: send it at once
   *    (as before the queue existed). If the server can't be reached, queue it.
   * 2. Otherwise queue it behind the others and send the queue.
   *
   * @param {OutboxEntry} entry The change
   * @returns {Promise<WriteResult<T>>} The server's answer, or `sent: false` when it waits
   * @throws {Error} When the server refuses it (it is not queued then)
   */
  async function write<T>(entry: OutboxEntry): Promise<WriteResult<T>> {
    // A new knot's local id isn't used anywhere yet, so its create can go out at once too
    const fresh = entry.kind === "knot" && entry.create;
    if (count.value === 0 && (fresh || !isLocalId(entry.knotId)) && !renamed.value[entry.knotId]) {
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
   * Queues a change behind the waiting ones, and starts sending, without waiting for it.
   * Blobs go this way: a knot save made after it queues behind it, so the server has the
   * image before a knot says it uses it.
   *
   * @param {OutboxEntry} entry The change
   * @returns {Promise<void>} Resolves once it is queued
   */
  async function queue(entry: OutboxEntry) {
    await enqueue(entry);
    void flush();
  }

  /**
   * After a restart, shows the changes that are still waiting on top of the
   * index kept on the device: attributes go on their cards (or make cards
   * for knots made offline), and deleted knots are removed.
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
            deleted: [e.knotId],
            user_attributes: null,
          },
          false,
        );
      } else if (e.kind === "attrs" && key) {
        const now = new Date().toISOString();
        const row = {
          knot_id: e.knotId,
          owner_id: "",
          ...e.body,
          key_version: 1,
          revision: 0,
          updated_at: now,
        };
        try {
          knots.upsertCard({ ...decryptAttributes(row, key), id: e.knotId, updatedAt: Date.now() });
        } catch {
          // Not readable with this key: leave it to the server
        }
      }
    }
  }

  /**
   * The knot as it waits in the queue: made offline (before the server has it), or edited
   * offline (newer than the server's copy), for opening it while offline.
   *
   * @param {string} id The knot's id (a local one, or the server's)
   * @returns {Promise<Knot>} The knot, from its waiting create or edit
   * @throws {Error} When it is not waiting
   */
  async function localKnot(id: string): Promise<Knot> {
    const entry = await db.entries
      .where("knotId")
      .equals(id)
      .filter((e) => e.kind === "knot")
      .first();
    if (!entry || entry.kind !== "knot") throw new Error(`No waiting knot ${id}`);
    const now = new Date().toISOString();
    return {
      ...entry.body,
      id,
      owner_id: "",
      key_version: 1,
      // An edit of a knot the server has: the revision it is based on
      revision: entry.body.revision ?? 0,
      created_at: now,
      updated_at: now,
    } as Knot;
  }

  // Logout: waiting changes must not be sent under another account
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
