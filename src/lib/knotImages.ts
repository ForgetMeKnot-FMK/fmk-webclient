import { clearBlobCache, getCachedBlob, putCachedBlob } from "@/lib/blobCache";
import { api, ApiError } from "@/lib/FMK/api";
import {
  blobSha256,
  decryptBlob,
  dedupTag,
  encryptBlob,
  unwrapBlobKey,
  wrapBlobKey,
} from "@/lib/FMK/blobs";
import type { KnotCover } from "@/lib/FMK/crypto";
import { ImageError, isSvg, makeThumbnail, prepareImage } from "@/lib/images";
import { useOutboxStore } from "@/stores/outbox";
import { useSessionStore } from "@/stores/session";
import { LRUCache } from "lru-cache";
import { v4 as uuidv4 } from "uuid"; // crypto.randomUUID is missing on plain-HTTP pages

/**
 * Images in knots (see docs/plans/images.md). In the knot's Markdown an image is
 * `![alt](fmk:img/<id>?w=<width>&h=<height>)`: the id of an encrypted blob on the server, and
 * its size in pixels, so the editor keeps its space before it loads. The blob's key is wrapped
 * with the master key and kept by the server, next to the blob.
 */

const IMAGE_REF = /fmk:img\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g;
// How long the duplicate check may take before the image is added as a new one
const LOOKUP_MS = 3_000;
// Object URLs kept for shown images (the oldest are revoked)
const URLS_MAX = 100;

// The image's link in the Markdown
export const imageRef = (id: string, width: number, height: number) =>
  `fmk:img/${id}?w=${width}&h=${height}`;

/**
 * Reads an image link: its blob id and size.
 *
 * Example: "fmk:img/0b6f...e2?w=1600&h=1200" gives the id, 1600 and 1200.
 *
 * @param {string} src The image's link
 * @returns {{ id: string, width?: number, height?: number } | null} Null for other links
 */
export function parseImageRef(src: string) {
  const m = /^fmk:img\/([0-9a-f-]{36})(?:\?(.*))?$/.exec(src);
  if (!m) return null;
  const q = new URLSearchParams(m[2] ?? "");
  const num = (k: string) => Number(q.get(k)) || undefined;
  return { id: m[1]!, width: num("w"), height: num("h") };
}

// The images a knot shows (each once, in order: the first is its cover's source)
export const blobIdsOf = (markdown: string) => [
  ...new Set(Array.from(markdown.matchAll(IMAGE_REF), (m) => m[1]!)),
];

// All the blobs a knot uses, for its saves (`blob_ids`): its images, and its cover's thumbnail
export const knotBlobIds = (markdown: string, cover: KnotCover | null) => [
  ...new Set([...blobIdsOf(markdown), ...(cover ? [cover.id] : [])]),
];

function masterKey() {
  const key = useSessionStore().masterKey;
  if (!key) throw new Error("No master key");
  return key;
}

const urls = new LRUCache<string, string>({
  max: URLS_MAX,
  dispose: (url) => URL.revokeObjectURL(url),
});
const loading = new Map<string, Promise<string>>();
// SVGs need their type (browsers sniff the other image types themselves)
const urlOf = (id: string, plain: Uint8Array) => {
  const type = isSvg(plain) ? "image/svg+xml" : "";
  const url = URL.createObjectURL(new Blob([plain as BlobPart], { type }));
  urls.set(id, url);
  return url;
};

// --- The per-knot quota (the server's: GET /blob/quota) ---
export type KnotQuota = { knot_count: number; knot_bytes: number };
// Until the server answers (offline): the server's defaults. The count is of blobs: one is
// kept for the knot's cover, so a knot has room for one image less (100 images by default)
const DEFAULT_QUOTA: KnotQuota = { knot_count: 101, knot_bytes: 25 * 1024 * 1024 };
export const maxImages = (q: KnotQuota) => q.knot_count - 1;
let quota: Promise<KnotQuota> | null = null;
export function knotQuota(): Promise<KnotQuota> {
  quota ??= api.get<KnotQuota>("/blob/quota").catch(() => {
    quota = null; // asked again next time
    return DEFAULT_QUOTA;
  });
  return quota;
}

// Encrypted sizes of blobs seen here (uploaded, found, or fetched)
const sizes = new Map<string, number>();

/**
 * A blob's encrypted size: known here, or kept on the device, or asked from the server
 * (its key's details). 0 when it can't be found out (offline): the server checks again.
 *
 * @param {string} id The blob's id
 * @returns {Promise<number>} Its size in bytes
 */
async function blobSize(id: string): Promise<number> {
  const known = sizes.get(id) ?? (await getCachedBlob(id))?.size;
  if (known !== undefined) return known;
  try {
    const info = await api.get<{ size: number }>(`/blob/${id}/key`);
    sizes.set(id, info.size);
    return info.size;
  } catch {
    return 0;
  }
}

/**
 * How much of its quota a knot uses: its images (counted), and their bytes with its other
 * blobs (the cover's thumbnail).
 *
 * @param {string[]} images The knot's images (`blobIdsOf` its Markdown)
 * @param {string[]} [others] Its other blobs (its cover's thumbnail)
 * @returns {Promise<{ count: number, bytes: number, quota: KnotQuota }>} The use, and the quota
 */
export async function knotImageUsage(images: string[], others: string[] = []) {
  const all = await Promise.all([...images, ...others].map(blobSize));
  return { count: images.length, bytes: all.reduce((a, b) => a + b, 0), quota: await knotQuota() };
}

// A size for people: "25 MB", or "100 KB" under a megabyte
export const sizeText = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KB`
    : `${+(bytes / (1024 * 1024)).toFixed(1)} MB`;

/**
 * Refuses a blob that would take a knot over its quota (as the server would, on save).
 *
 * 1. An image the knot shows already costs nothing.
 * 2. Count: the knot's images, with a new one, must leave a blob for the cover.
 * 3. Bytes: all its blobs, with the new one, within the quota.
 *
 * @param {string[]} images The knot's images now
 * @param {string[]} others Its other blobs (its cover's thumbnail)
 * @param {string | null} id The image being added; null for a cover (not an image)
 * @param {number} size The new blob's encrypted size
 * @throws {ImageError} When the knot would have too many images, or too many bytes
 */
async function checkQuota(images: string[], others: string[], id: string | null, size: number) {
  if (id && images.includes(id)) return;
  const use = await knotImageUsage(images, others);
  const max = maxImages(use.quota);
  if (use.count + (id ? 1 : 0) > max) throw new ImageError(`A knot can have ${max} images at most.`);
  if (use.bytes + size > use.quota.knot_bytes)
    throw new ImageError(`A knot's images can't go over ${sizeText(use.quota.knot_bytes)}.`);
}

/**
 * A blob's decrypted bytes: from the copy kept on the device, or fetched from the server
 * (the bytes and the wrapped key, then kept on the device).
 *
 * @param {string} id The blob's id
 * @returns {Promise<Uint8Array>} The plain bytes
 * @throws {Error} If it can't be fetched or decrypted
 */
async function loadPlain(id: string): Promise<Uint8Array> {
  let blob = await getCachedBlob(id);
  if (!blob) {
    const [data, info] = await Promise.all([
      api.getBytes(`/blob/${id}`),
      api.get<{ wrapped_key: string; wrapped_key_iv: string }>(`/blob/${id}/key`),
    ]);
    blob = { id, data, wrappedKey: info.wrapped_key, wrappedKeyIv: info.wrapped_key_iv, size: 0, usedAt: 0 };
    await putCachedBlob(blob);
  }
  sizes.set(id, blob.data.length);
  return decryptBlob(blob.data, unwrapBlobKey(blob.wrappedKey, blob.wrappedKeyIv, masterKey()));
}

/**
 * The address to show an image at (an object URL of its decrypted bytes).
 *
 * 1. Shown before: the same URL.
 * 2. Otherwise decrypt it (`loadPlain`: the device copy, or the server's).
 *
 * @param {string} id The blob's id
 * @returns {Promise<string>} A `blob:` URL
 * @throws {Error} If it can't be fetched or decrypted
 */
export function imageUrl(id: string): Promise<string> {
  const hit = urls.get(id);
  if (hit) return Promise.resolve(hit);
  let p = loading.get(id);
  if (!p) {
    p = loadPlain(id)
      .then((plain) => urlOf(id, plain))
      .finally(() => loading.delete(id));
    loading.set(id, p);
  }
  return p;
}

/**
 * Encrypts new bytes as a blob of the user's: kept on the device, shown at once, and queued
 * for upload (before the knot's next save, which lists it).
 *
 * @param {Uint8Array} plain The bytes (an image or a thumbnail, ready)
 * @param {string} [tag] Its dedup tag, when it was looked up first
 * @returns {Promise<string>} The new blob's id
 */
async function storeBlob(plain: Uint8Array, tag?: string): Promise<string> {
  const id = uuidv4();
  const { key: blobKey, data } = encryptBlob(plain);
  const wrapped = wrapBlobKey(blobKey, masterKey());
  sizes.set(id, data.length);
  urlOf(id, plain);
  await putCachedBlob({ id, data, wrappedKey: wrapped.data, wrappedKeyIv: wrapped.iv });
  await useOutboxStore().queue({
    kind: "blob",
    knotId: id,
    body: {
      data,
      wrapped_key: wrapped.data,
      wrapped_key_iv: wrapped.iv,
      sha256: blobSha256(data),
      ...(tag && { tag }),
    },
  });
  return id;
}

/**
 * Makes a knot's cover: a thumbnail of its first image (see docs/plans/knot-types.md).
 *
 * 1. Decrypt the image (`loadPlain`).
 * 2. Make a small WebP of it (`makeThumbnail`, SVGs too).
 * 3. Check it fits the knot's quota with the knot's other blobs: if not, no cover.
 * 4. Store it as a new blob (`storeBlob`: kept, queued for upload).
 *
 * Example: a knot whose first image is a 2048 × 1365 photo gets a 480 × 320 cover.
 *
 * @param {string} source The first image's blob id
 * @param {string[]} images The knot's images (its old cover is being replaced: not counted)
 * @returns {Promise<KnotCover | null>} The cover, or null when it doesn't fit the quota
 * @throws {Error} If the image can't be fetched or read (offline, for an image not kept here)
 */
export async function makeCover(source: string, images: string[]): Promise<KnotCover | null> {
  const thumb = await makeThumbnail(await loadPlain(source));
  const size = thumb.bytes.length + 24 + 17 * Math.ceil(thumb.bytes.length / 65536 || 1);
  try {
    await checkQuota(images, [], null, size);
  } catch (e) {
    if (e instanceof ImageError) return null;
    throw e;
  }
  const id = await storeBlob(thumb.bytes);
  return { id, source, w: thumb.width, h: thumb.height };
}

// Blobs of an editor's knot that aren't in its Markdown (its cover's thumbnail), set by the
// editor: adding an image counts them against the quota too
export const extraBlobIds = new WeakMap<object, () => string[]>();

// The user's blob made from the same file, if the server has one (null offline, or when slow)
async function findDuplicate(tag: string) {
  if (!useOutboxStore().online) return null;
  const lookup = api
    .get<{ id: string; wrapped_key: string; wrapped_key_iv: string; size: number }>(
      `/blob?tag=${encodeURIComponent(tag)}`,
    )
    .catch((e) => (e instanceof ApiError && e.status === 404 ? null : Promise.reject(e)));
  const slow = new Promise<null>((done) => setTimeout(() => done(null), LOOKUP_MS));
  return Promise.race([lookup, slow]).catch(() => null);
}

/**
 * Adds an image for a knot, and gives its Markdown link.
 *
 * 1. Hash the original file with the account's key (`dedupTag`), and ask the server for
 *    it (online only). Found: use that blob.
 * 2. Otherwise prepare it (`prepareImage`: SVGs cleaned, others resized to WebP), make a
 *    key and an id, encrypt, and wrap the key.
 * 3. Check the knot's quota with it (count and size): over it, refuse.
 * 4. Keep it on the device, show it at once, and queue the upload in the outbox (it goes
 *    before the knot's next save; offline, it waits).
 *
 * Example: the same photo added to two knots is uploaded once; both point to one blob.
 *
 * @param {File} file The picked, pasted or dropped image
 * @param {string[]} images The images the knot shows already (`blobIdsOf` its Markdown)
 * @param {string[]} others Its other blobs (its cover's thumbnail)
 * @returns {Promise<string>} Its link (`fmk:img/...`)
 * @throws {ImageError} If the file isn't an image the app takes, or the knot is full
 */
export async function addImage(file: File, images: string[], others: string[]): Promise<string> {
  const original = new Uint8Array(await file.arrayBuffer());
  const tag = dedupTag(original, masterKey());
  const found = await findDuplicate(tag);
  const image = await prepareImage(file);
  if (found) {
    await checkQuota(images, others, found.id, found.size);
    sizes.set(found.id, found.size);
    urlOf(found.id, image.bytes); // shown from this file; same picture
    return imageRef(found.id, image.width, image.height);
  }

  const encrypted = image.bytes.length + 24 + 17 * Math.max(1, Math.ceil(image.bytes.length / 65536));
  await checkQuota(images, others, "new", encrypted);
  // Looked up (online): the server may use the tag to spot this file again
  const id = await storeBlob(image.bytes, useOutboxStore().online ? tag : undefined);
  return imageRef(id, image.width, image.height);
}

// Logout: forget the shown images and the kept blobs
export async function clearImages() {
  urls.clear();
  loading.clear();
  sizes.clear();
  quota = null;
  await clearBlobCache();
}
