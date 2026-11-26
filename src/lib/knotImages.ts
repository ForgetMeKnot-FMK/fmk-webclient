import { clearBlobCache, getCachedBlob, putCachedBlob } from "@/lib/blobCache";
import { api, ApiError } from "@/lib/FMK/api";
import {
  blobSha256,
  decryptBlob,
  dedupTag,
  encryptBlob,
  encryptedBlobSize,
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
 **************************************************************************************************
 *************************************** Images in Knots ******************************************
 **************************************************************************************************
 *
 * In the knot's Markdown, an image is represented with the following syntax:
 *
 * `[alt](fmk:img/<ID>?w=<WIDTH>&h=<HEIGHT>)`
 *
 * Here, `ID` represents the ID of the encrypted blob associated with the image. `WIDTH` and
 * `HEIGHT` represent the actual dimensions of the image in pixels. The dimensions are needed
 * here so that the editor can reserve the real-estate required to place the image, before it
 * is loaded.
 *
 * The blob, when received from the server, is in encrypted form, so it needs to be decrypted
 * first. We can decrypt it using its key, which is wrapped using the master key, and the IV
 * we get back from the server along with the blob.
 *
 * Similarly, when adding new images to knots, we need to encrypt it with a random key, wrap the
 * key, and send the encrypted blob, the wrapped key, and the IV to the server for storage.
 */

const IMAGE_REF = /fmk:img\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g;

/**
 * How long a duplicate check can take before an image is added as a new one
 */
const LOOKUP_MS = 3_000;

/**
 * Size of the LRU Cache used to store object URLs for rendered images
 */
const URLS_MAX = 100;

// The image's link in the Markdown

/**
 * Gets the image link for the Markdown.
 *
 * @param id {string} Image blob ID
 * @param width {number} Width of the image in px
 * @param height {number} Height of the image in px
 * @returns {string} An image link that can be placed in the knot Markdown
 */
export const imageRef = (id: string, width: number, height: number) =>
  `fmk:img/${id}?w=${width}&h=${height}`;

/**
 * Parses an image link and returns the blob ID and dimensions of the image.
 *
 * Example:
 *
 * "fmk:img/0b6f...e2?w=1600&h=1200"
 *
 * Will give us:
 * + The blob's ID:   0b6f...e2
 * + The width (px):  1600
 * + The height (px): 1200
 *
 * @param {string} src The image link (starting with `fmk:img/`)
 * @returns {{ id: string, width?: number, height?: number } | null} Null for other links
 */
export function parseImageRef(src: string): {
  id: string;
  width?: number;
  height?: number;
} | null {
  /**
   * Regex breakdown:
   *
   * 1. Starts with `fmk:img/`
   * 2. Followed by a UUID (4 hyphens, 32 lowercase hex characters, 36 characters in total)
   * 3. Followed by the URL search params (?w=<WIDTH>&h=<HEIGHT>)
   *
   * Note: We do not parse the URL search params with our regex. We rely on `URLSearchParams`.
   */
  const m = /^fmk:img\/([0-9a-f-]{36})(?:\?(.*))?$/.exec(src); //TODO: Also match uppercase UUID
  if (!m) return null;
  const q = new URLSearchParams(m[2] ?? "");
  const num = (k: string) => Number(q.get(k)) || undefined;
  return { id: m[1]!, width: num("w"), height: num("h") };
}

/**
 * Get the IDs for all the unique image blobs used in a markdown.
 *
 * Note: The first image in this list is used as the knot cover.
 *
 * @param markdown {string} The markdown as a string.
 * @returns {string[]} The list of unique blob IDs representing the images in the markdown.
 */
export const blobIdsOf = (markdown: string): string[] => [
  ...new Set(Array.from(markdown.matchAll(IMAGE_REF), (m) => m[1]!)),
];

/**
 * Get the IDs for all the unique image blobs used in a knot's markdown.
 *
 * Note: The knot cover can be passed as an argument here.
 *
 * @param markdown {string} The knot markdown
 * @param cover {KnotCover | null} Optional, the knot cover image
 * @returns {string[]} The list of unique blob IDs representing the images in the markdown,
 *          including the provided knot cover.
 */
export const knotBlobIds = (markdown: string, cover: KnotCover | null): string[] => [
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

/**
 * Maps a blob ID to its pending blob URL.
 */
const loading = new Map<string, Promise<string>>();

/**
 * Get the URL fo the blob (different from the image link in the markdown).
 *
 * Note: For SVG images, the type needs to be included.
 *
 * @param id {string} The blob ID
 * @param plain {Uint8Array} The plain bytes of the image (decrypted form)
 * @returns {string} The blob URL of the image
 */
const urlOf = (id: string, plain: Uint8Array): string => {
  const type = isSvg(plain) ? "image/svg+xml" : "";
  const url = URL.createObjectURL(new Blob([plain as BlobPart], { type }));
  urls.set(id, url);
  return url;
};

/**
 * The per-knot quota.
 *
 * This quota can be fetched using a GET request sent to `/blob/quota`.
 */
export type KnotQuota = { knot_count: number; knot_bytes: number };

/**
 * Typically, we ask the server for the quota values, but until the server responds,
 * we use the defaults.
 *
 * The default quota:
 * + A maximum of 100 image blobs, excluding the knot cover.
 * + A maximum of 25 MB for the blobs.
 */
const DEFAULT_QUOTA: KnotQuota = { knot_count: 101, knot_bytes: 25 * 1024 * 1024 };
export const maxImages = (q: KnotQuota) => q.knot_count - 1;
let quota: Promise<KnotQuota> | null = null;
export function knotQuota(): Promise<KnotQuota> {
  quota ??= api.get<KnotQuota>("/blob/quota").catch(() => {
    /* We need to ask the server again */
    quota = null;
    return DEFAULT_QUOTA;
  });
  return quota;
}

/**
 * Mapping between the blob ID and the encrypted blob's size in bytes.
 *
 * This keeps track of sizes for the blobs encountered so far, during:
 * + Uploads
 * + Reads
 * + Size lookups
 * + Duplicate lookups
 */
const sizes = new Map<string, number>();

/**
 * Get the size of an encrypted blob.
 *
 * The encrypted blob's size can be fetched from the `sizes` map, or from the blob
 * in the cache or in the server. The size defaults to 0 if the blob is not found.
 *
 * @param {string} id The blob's ID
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
 * Calculates the quota used by a knot.
 *
 * What counts against the quota:
 * 1. The number of images in the knot
 * 2. The total number of bytes used up by the images in the knot
 * 3. The bytes used by other blobs in the knot (e.g. the cover image)
 *
 * @param {string[]} images The knot's images (`blobIdsOf` its markdown)
 * @param {string[]} [others] Its other blobs (e.g. its cover's thumbnail)
 * @returns {Promise<{ count: number, bytes: number, quota: KnotQuota }>} The use, and the quota
 */
export async function knotImageUsage(
  images: string[],
  others: string[] = [],
): Promise<{ count: number; bytes: number; quota: KnotQuota }> {
  const all = await Promise.all([...images, ...others].map(blobSize));
  return { count: images.length, bytes: all.reduce((a, b) => a + b, 0), quota: await knotQuota() };
}

/**
 * Given any size in bytes, forms the human-readable version of it.
 *
 * For example, `26214400 bytes` will be converted to the string "25 MB".
 *
 * @param bytes {number} The size in bytes
 * @returns The human-readable version of the given size
 */
export const sizeText = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KB`
    : `${+(bytes / (1024 * 1024)).toFixed(1)} MB`;

/**
 * Refuses a blob that would make a knot exceed its quota.
 *
 * Normally, the server would reject blobs like this so we can rely on the server to
 * deal with the quota. But this also needs to be done on the client, in order to deal
 * with offline additions.
 *
 * 1. Blobs already added to the knot are not counted again.
 *    Its link can be reused in the same knot for free, as its just extra text.
 * 2. Counts what the total number of unique blobs will be in the knot, after the new one
 *    gets added. This excludes the knot cover.
 * 3. Checks what the total size of all the unique blobs will be in the knot, after the new
 *    one gets added. This does NOT exclude the knot cover.
 *
 * @param {string[]} images The knot's image blob IDs (existing ones)
 * @param {string[]} others Its other blobs (e.g. its cover's thumbnail)
 * @param {string | null} id The image being added,
 *                           `null` for a cover, and "new" for placeholder blobs (new images)
 * @param {number} size The new encrypted blob's size
 * @throws {ImageError} When the knot would have too many images, or too many bytes
 */
async function checkQuota(images: string[], others: string[], id: string | null, size: number) {
  if (id && images.includes(id)) return;
  const use = await knotImageUsage(images, others);
  const max = maxImages(use.quota);
  if (use.count + (id ? 1 : 0) > max)
    throw new ImageError(`A knot can have ${max} images at most.`);
  if (use.bytes + size > use.quota.knot_bytes)
    throw new ImageError(`A knot's images can't go over ${sizeText(use.quota.knot_bytes)}.`);
}

/**
 * Get a blob's decrypted bytes by ID.
 *
 * This can be fetched from either the blob cache, or the server.
 *
 * @param {string} id The blob's ID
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
    blob = {
      id,
      data,
      wrappedKey: info.wrapped_key,
      wrappedKeyIv: info.wrapped_key_iv,
      size: 0,
      usedAt: 0,
    };
    await putCachedBlob(blob);
  }
  sizes.set(id, blob.data.length);
  return decryptBlob(blob.data, unwrapBlobKey(blob.wrappedKey, blob.wrappedKeyIv, masterKey()));
}

/**
 * Get the object URL of the blob by its ID.
 *
 * Steps:
 * 1. If the URL has been cached, its fetched from the cache (see `urlOf` and `loading`).
 * 2. Otherwise we fetch the encrypted blob by its ID, then decrypt it (see `loadPlain`).
 *
 * @param {string} id The blob's ID
 * @returns {Promise<string>} Object URL for the decrypted blob (image)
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
 * Encrypts a new image as a blob.
 *
 * This blob is first put on the blob cache and the UI renders it from the cache.
 * Then it is queued for upload, and needs to occur BEFORE the knot's next save.
 * The knot's next save can then reference the blob.
 *
 * @param {Uint8Array} plain The plain bytes of the image or thumbnail
 * @param {string} [tag] Its deduplication tag
 * @returns {Promise<string>} The new blob's ID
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
    targetId: id,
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
 * Generate a knot's cover from the first image of a knot.
 *
 * Steps:
 * 1. Decrypt the image (`loadPlain`). We need to provide the first image's blob ID.
 * 2. Make a small WebP of it (`makeThumbnail`).
 * 3. Check it fits the knot's quota with the knot's images.
 *    We exclude the old cover here, as we are trying to replace it anyway.
 *    If it does not fit, we do not generate a cover.
 * 4. Store it as a new blob (see `storeBlob`).
 *
 * Example: If the first image in a knot is a 2048 × 1365 photo, a 480 × 320 cover is generated.
 *
 * @param {string} source The first image's blob ID
 * @param {string[]} images The knot's images
 *                   (since its old cover is being replaced, that will not be counted)
 * @returns {Promise<KnotCover | null>} The cover, or null when it doesn't fit the quota
 * @throws {Error} If the source image can't be fetched or read
 */
export async function makeCover(source: string, images: string[]): Promise<KnotCover | null> {
  const thumb = await makeThumbnail(await loadPlain(source));
  try {
    await checkQuota(images, [], null, encryptedBlobSize(thumb.bytes.length));
  } catch (e) {
    if (e instanceof ImageError) return null;
    throw e;
  }
  const id = await storeBlob(thumb.bytes);
  return { id, source, w: thumb.width, h: thumb.height };
}

/**
 * The blob IDs of an editor's knot that are not in its Markdown
 * (Currently, its only the cover's thumbnail).
 *
 * The `KnotEditor` has a getter for each editor.
 * Whenever an image is added, the quota check accounts for these blobs too.
 * In case of the cover image, it is excluded from the image count quota, but
 * is included in the image size quota.
 *
 * The mapping here is between an `Editor` instance, and its getter.
 * The getter returns the extra blob IDs.
 *
 * Note: We use a `WeakMap` here so that when the editor is closed, its entry
 * can get garbage-collected.
 */
export const extraBlobIds = new WeakMap<object, () => string[]>();

/**
 * Ask the server if a blob already exists for a file, using the deduplication tag.
 *
 * If the server has an existing blob (the file is a re-upload), we get back the blob.
 *
 * Otherwise, we get back a `null`, when:
 * + The lookup time exceeds our limit (see `LOOKUP_MS`)
 * + The blob does not exist already on the server
 * + When we are offline or the server is unreachable.
 *
 * @param tag The deduplication tag
 * @returns {Promise<
 *            {id: string, wrapped_key: string, wrapped_key_iv: string, size: number}
 *            | null>} Either the blob if it exists, or a `null` if the blob does not exist,
 *                     the lookup took too long, we are offline, or the server is unreachable.
 */
async function findDuplicate(
  tag: string,
): Promise<{ id: string; wrapped_key: string; wrapped_key_iv: string; size: number } | null> {
  if (!useOutboxStore().online) return null;
  const lookup = api
    .get<{
      id: string;
      wrapped_key: string;
      wrapped_key_iv: string;
      size: number;
    }>(`/blob?tag=${encodeURIComponent(tag)}`)
    .catch((e) => (e instanceof ApiError && e.status === 404 ? null : Promise.reject(e)));
  const slow = new Promise<null>((done) => setTimeout(() => done(null), LOOKUP_MS));
  return Promise.race([lookup, slow]).catch(() => null);
}

/**
 * Adds an image to a knot, and gets its markdown link.
 *
 * Steps:
 * 1. Hash the original file with the account's key. This is the deduplication tag.
 *    We ask the server (using this tag) to check if a blob for the file already exists.
 *    If it does, we use that blob.
 * 2. We prepare the image by validating, resizing, and cleaning it (see `prepareImage`).
 *    For blobs already found, this will still get the dimensions (needed for creating the
 *    link), as well as the local object URL. *
 * 3. We check the knot's quota (count and size) to see if it can be added to the knot.
 *    If not, we reject the addition. Otherwise, we proceed.
 * 4. If it's a fresh blob, we then do the following:
 *    + Make a random key and ID
 *    + Encrypt the image bytes and wrap the random key.
 * 5. We cache the blob on-device (see `blobCache`), render it in the UI at once, and then
 *    queue the upload in the outbox. If the blob had already existed (from step 1), we do not
 *    cache it, nor do we make an upload request for the blob. We can just render it.
 *    But we do need to save its reference on the knot.
 *
 * Note: If online, the blob upload must occur before the knot's next save.
 *
 * Example case:
 *
 * The same image, when added to two knots will only ever be uploaded once.
 * Both references to the image will point to one blob.
 *
 * @param {File} file The image to be added (from user input)
 * @param {string[]} images The knot's existing images (the `blobIdsOf` its markdown)
 * @param {string[]} others Its other blobs (e.g. its cover's thumbnail)
 * @returns {Promise<string>} Its link (`fmk:img/...`)
 * @throws {ImageError} If the file isn't an image the app can accept, or if the knot is full
 */
export async function addImage(file: File, images: string[], others: string[]): Promise<string> {
  const original = new Uint8Array(await file.arrayBuffer());
  const tag = dedupTag(original, masterKey());
  const found = await findDuplicate(tag);
  const image = await prepareImage(file);
  if (found) {
    await checkQuota(images, others, found.id, found.size);
    sizes.set(found.id, found.size);
    urlOf(found.id, image.bytes);
    return imageRef(found.id, image.width, image.height);
  }

  await checkQuota(images, others, "new", encryptedBlobSize(image.bytes.length));
  /**
   * Store the blob and get back the generated ID.
   */
  const id = await storeBlob(image.bytes, tag);
  return imageRef(id, image.width, image.height);
}

/**
 * Clears the rendered images, cached blobs and related states.
 *
 * These must be cleared on logout.
 *
 * @returns {Promise<void>} Resolves when completed
 */
export async function clearImages(): Promise<void> {
  urls.clear();
  loading.clear();
  sizes.clear();
  quota = null;
  await clearBlobCache();
}
