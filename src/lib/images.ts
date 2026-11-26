import DOMPurify from "dompurify";

/**
 **************************************************************************************************
 ************************************* Image Pre-processing ***************************************
 **************************************************************************************************
 *
 * Images need to be scaled and cleaned before encryption. Scaling is to normalize the file size
 * to be within a certain range. Cleaning is specifically for SVG files.
 *
 * An SVG file can come with a script. That script will run when we render the SVG using a blob
 * URL. To prevent this, we can make use of `DOMPurify` to sanitize the SVG, so that we can get
 * rid of scripts, event listeners, links, etc.
 *
 * Image files of other types (including GIFs) are decoded, scaled to be at most 2048 px on the
 * longer side (see `MAX_SIDE`), then encoded as WebP with 85% quality (see `QUALITY`) on an
 * HTML5 canvas. If the browser cannot encode WebP, JPEG is used as a fallback.
 * Re-encoding the image this way will drop all EXIF data from the image.
 *
 * Note: For GIFs, we can only render its first frame (may change in a later version).
 *
 * After all this pre-processing, if the image still exceeds 9 MiB, the image is refused.
 */

/**
 * Image scaling is done so that the longer side is scaled down to a maximum value.
 *
 * The value is currently 2048 px.
 */
const MAX_SIDE = 2048;

/**
 * Image encoding is done with this quality (fractional, 0 to 1) specifier.
 *
 * It is currently set to 0.85, i.e. 85% quality.
 */
const QUALITY = 0.85;

/**
 * The largest image size allowed after pre-processing (before encryption).
 *
 * The limit is currently set to 9 MiB.
 */
export const MAX_IMAGE_BYTES = 9 * 1024 * 1024;

/**
 * Error thrown when the image cannot be added.
 */
export class ImageError extends Error {}

/**
 * The prepared image that we end up with, after the pre-processing is complete.
 *
 * Contains the image bytes, as well as the dimensions in pixels.
 */
export type PreparedImage = { bytes: Uint8Array; width: number; height: number };

/**
 * Pre-processes an image file into a form that can be put inside a knot.
 *
 * Steps:
 * 1. For SVGs, we skip the scaling. We only clean and encode it (see `prepareSvg`).
 *    After cleaning the SVG, we go to step 5.
 * 2. Every other image (including GIFs) is at first decoded (using `createImageBitmap`).
 * 3. The image is then scaled down so that its longer side is at most `MAX_SIDE` pixels.
 * 4. Afterwards, it is re-encoded as WebP (quality specified) on a canvas (see `QUALITY`).
 *    For browsers with no WebP encoding support, we fallback to using JPEG.
 * 5. When the above steps are completed, if the pre-processed image we end up with
 *    exceeds the maximum specified limit, we refuse the image (see `MAX_IMAGE_BYTES`).
 *
 * Note: GIF files will end up with only the first frame as an image for now.
 * i.e. it will not be rendered/stored as an animated image.
 *
 * Example: A 4000 × 3000 photo of 4 MB becomes a 2048 × 1536 WebP of about 300 KB.
 *
 * @param {File} file The image file, from user input
 * @returns {Promise<PreparedImage>} The bytes, and the size in pixels
 * @throws {ImageError} If it isn't a supported image file, if the image is too big after
 *                      pre-processing, or if it cannot be read.
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  if (file.type === "image/svg+xml") return check(await prepareSvg(file));
  if (!file.type.startsWith("image/")) throw new ImageError("Not an image.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageError("Could not read the image.");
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
    if (!blob) throw new ImageError("Could not read the image.");
    return check({ bytes: await bytesOf(blob), width: w, height: h });
  } finally {
    bitmap.close();
  }
}

/**
 * Cleans the SVG file so that it is safe to use.
 *
 * An SVG file can come with a script. That script will run when we render the SVG using a blob
 * URL. To prevent this, we can make use of `DOMPurify` to sanitize the SVG, so that we can get
 * rid of scripts, event listeners, links, etc.
 *
 * Steps:
 * 1. Clean with DOMPurify.
 * 2. Refuse the image if it does not start with `<svg`. Otherwise we continue.
 * 3. Load the SVG in an `<img>` tag with its size.
 *    If there is no size information available, we default to 300 x 150 px.
 *
 *
 * Here, the size of the SVG is the size after cleaning.
 *
 * Example:
 *
 * + Before cleaning: `<svg onload="alert(1)"><script>…</script><rect/></svg>`
 * + After cleaning:  `<svg><rect></rect></svg>`
 *
 * The `<svg>` tag is kept. If the result does not start with `<svg`, the file is refused.
 *
 * @param {File} file The SVG file
 * @returns {Promise<PreparedImage>} The cleaned SVG, and its size in pixels
 * @throws {ImageError} If it can't be read as an SVG
 */
async function prepareSvg(file: File): Promise<PreparedImage> {
  const clean = DOMPurify.sanitize(await file.text(), {
    USE_PROFILES: { svg: true, svgFilters: true },
  });
  /**
   * Unlike what we do in `isSVG`, we do not need to check for an optional
   * `<?xml ... ?>` here, as DOMPurify will remove it during sanitization
   */
  if (!/^\s*<svg[\s>]/i.test(clean)) throw new ImageError("Could not read the SVG.");
  const bytes = new TextEncoder().encode(clean);
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { bytes, width: img.naturalWidth || 300, height: img.naturalHeight || 150 };
  } catch {
    throw new ImageError("Could not read the SVG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A knot's cover image width in pixels.
 */
const THUMB_WIDTH = 480;
/**
 * A knot's cover image height in pixels.
 */
const THUMB_HEIGHT = 960;

/**
 * Generates a small WebP version of the image, for the knot cover thumbnail.
 *
 * Note: This will also re-encode an SVG into a raster image for the thumbnail.
 *
 * Steps:
 * 1. Load the image as an `<img>`.
 * 2. Scale it down to at most 480 px wide and 960 px tall.
 * 3. Draw it on a canvas, and encode WebP (JPEG as a fallback if WebP is not supported).
 *
 * Example: A 2048 × 1365 photo will give us a 480 × 320 thumbnail of about 30 KB.
 *
 * @param {Uint8Array} plain The image's bytes (decrypted)
 * @returns {Promise<PreparedImage>} The thumbnail, and its size
 * @throws {ImageError} If the image can't be read
 */
export async function makeThumbnail(plain: Uint8Array): Promise<PreparedImage> {
  /**
   * When making the blob URL for the render, we need to pass in a type as an option in
   * the constructor, where for SVGs, it needs to be explicitly stated as `image/svg+xml`.
   * For other image types, it's not necessary to state it explicitly.
   */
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
    if (!blob) throw new ImageError("Could not read the image.");
    return { bytes: await bytesOf(blob), width: canvas.width, height: canvas.height };
  } catch (e) {
    throw e instanceof ImageError ? e : new ImageError("Could not read the image.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Parses the first 512 bytes of an image and returns whether the bytes are from an SVG file.
 *
 * @param {Uint8Array} bytes The image file's bytes
 * @returns {boolean} Whether the bytes are the starting bytes of an SVG file
 */
export const isSvg = (bytes: Uint8Array): boolean =>
  /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 512)));

/**
 * Encodes the image in the canvas into a WebP blob (or a JPEG blob if WebP is unsupported).
 *
 * @param {HTMLCanvasElement} canvas The HTML canvas containing the rendered image
 * @param {string} type The encoding mimetype to encode the blob in
 * @returns {Promise<Blob | null>} The encoded blob, or null if the encoding failed
 */
const encode = (canvas: HTMLCanvasElement, type: string): Promise<Blob | null> =>
  new Promise<Blob | null>((done) =>
    canvas.toBlob((b) => done(b && b.type === type ? b : null), type, QUALITY),
  );

/**
 * Returns the bytes from a file blob.
 *
 * @param {Blob} b The file blob
 * @returns {Promise<Uint8Array>} The bytes from the file blob
 */
const bytesOf = async (b: Blob): Promise<Uint8Array> => new Uint8Array(await b.arrayBuffer());

function check(image: PreparedImage) {
  if (image.bytes.length > MAX_IMAGE_BYTES) {
    throw new ImageError("Provided image was too big.");
  }
  return image;
}
