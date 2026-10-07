import DOMPurify from "dompurify";

// Images before they are encrypted: SVGs cleaned, other images resized and re-encoded

const MAX_SIDE = 2048; // px, the long side
const QUALITY = 0.85;
// The largest image kept (bytes, before encryption). The server takes 10 MiB encrypted
export const MAX_IMAGE_BYTES = 9 * 1024 * 1024;

// An image that can't be added; its message is for the user
export class ImageError extends Error {}

export type PreparedImage = { bytes: Uint8Array; width: number; height: number };

/**
 * Turns a picked file into the image a knot keeps.
 *
 * 1. SVGs stay SVGs (`prepareSvg`): cleaned of scripts, never resized.
 * 2. Every other image (GIFs too) is decoded (`createImageBitmap`: off the page's thread),
 *    scaled to at most 2048 px on the long side, and encoded as WebP (quality 0.85) on a
 *    canvas; JPEG where a browser can't encode WebP. Re-encoding drops EXIF data (the
 *    location!). A GIF keeps only its first frame.
 * 3. Too big afterwards (over 9 MiB): refused.
 *
 * Example: a 4000 × 3000 phone photo of 4 MB becomes a 2048 × 1536 WebP of about 300 KB.
 *
 * @param {File} file The picked, pasted or dropped file
 * @returns {Promise<PreparedImage>} The bytes, and the size in pixels
 * @throws {ImageError} If it isn't an image the app takes
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  if (file.type === "image/svg+xml") return check(await prepareSvg(file));
  if (!file.type.startsWith("image/")) throw new ImageError("That isn't an image.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageError("That image can't be read.");
  }
  try {
    const { width, height } = bitmap;
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
    const blob =
      (await encode(canvas, "image/webp")) ?? (await encode(canvas, "image/jpeg")) ?? null;
    if (!blob) throw new ImageError("That image can't be read.");
    return check({ bytes: await bytesOf(blob), width: w, height: h });
  } finally {
    bitmap.close();
  }
}

/**
 * An SVG, made safe to keep. SVGs can carry scripts: inside an `<img>` they never run, but
 * opening the image on its own (its `blob:` address in a tab) would run them in the app's
 * page. So it is cleaned (DOMPurify, SVG profile: no scripts, no event handlers, no links
 * out) and kept as text. Its size comes from loading the cleaned SVG as an image.
 *
 * Example: `<svg onload="alert(1)"><script>…</script><rect/></svg>` keeps only the `<rect/>`.
 *
 * @param {File} file The SVG file
 * @returns {Promise<PreparedImage>} The cleaned SVG, and its size in pixels
 * @throws {ImageError} If it can't be read as an SVG
 */
async function prepareSvg(file: File): Promise<PreparedImage> {
  const clean = DOMPurify.sanitize(await file.text(), {
    USE_PROFILES: { svg: true, svgFilters: true },
  });
  if (!/^\s*<svg[\s>]/i.test(clean)) throw new ImageError("That SVG can't be read.");
  const bytes = new TextEncoder().encode(clean);
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { bytes, width: img.naturalWidth || 300, height: img.naturalHeight || 150 };
  } catch {
    throw new ImageError("That SVG can't be read.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// A cover's largest size (px): cards are about 240 px wide, twice that for sharp screens
const THUMB_WIDTH = 480;
const THUMB_HEIGHT = 960;

/**
 * A small WebP of an image, for its knot's card (the cover). SVGs too: drawn on a canvas,
 * so a card never draws a big vector image.
 *
 * 1. Load the image (any type, SVG with its type) as an `<img>`.
 * 2. Scale it to at most 480 px wide and 960 px tall (never up).
 * 3. Draw it on a canvas, and encode WebP (JPEG where a browser can't).
 *
 * Example: a 2048 × 1365 photo gives a 480 × 320 thumbnail of about 30 KB.
 *
 * @param {Uint8Array} plain The image's bytes (decrypted)
 * @returns {Promise<PreparedImage>} The thumbnail, and its size
 * @throws {ImageError} If the image can't be read
 */
export async function makeThumbnail(plain: Uint8Array): Promise<PreparedImage> {
  const type = isSvg(plain) ? "image/svg+xml" : "";
  const url = URL.createObjectURL(new Blob([plain as BlobPart], { type }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const width = img.naturalWidth || 300;
    const height = img.naturalHeight || 150;
    const scale = Math.min(1, THUMB_WIDTH / width, THUMB_HEIGHT / height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = (await encode(canvas, "image/webp")) ?? (await encode(canvas, "image/jpeg"));
    if (!blob) throw new ImageError("That image can't be read.");
    return { bytes: await bytesOf(blob), width: canvas.width, height: canvas.height };
  } catch (e) {
    throw e instanceof ImageError ? e : new ImageError("That image can't be read.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// An image's type from its bytes: SVGs must be served as SVG (browsers sniff the others)
export const isSvg = (bytes: Uint8Array) =>
  /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 512)));

// The canvas as an image of this type, or null where the browser can't encode it
const encode = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((done) =>
    canvas.toBlob((b) => done(b && b.type === type ? b : null), type, QUALITY),
  );

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

function check(image: PreparedImage) {
  if (image.bytes.length > MAX_IMAGE_BYTES) throw new ImageError("That image is too big.");
  return image;
}
