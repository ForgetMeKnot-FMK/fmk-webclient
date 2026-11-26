import sodium from "libsodium-wrappers-sumo";
import { b64enc, open, seal } from "./crypto";

/**
 * This file contains logic related to the encryption of a blob (an image added in a knot)
 *
 * The data bytes of a blob are arranged as 64 KiB chunks, where:
 *
 * + A stream encryption scheme is used, i.e. libsodium's secretstream (XChaCha20-Poly1305)
 * + There is one header of 24-bytes at the start of the blob (header contains the IV)
 * + There are N chunks, each of 64 KiB length, placed back-to-back
 * + The last chunk may have >= 0 and <= 64 K bytes, in which case its NOT padded
 * + A chunk can have 0 bytes only if the blob is empty
 * + Each chunk also needs 17 extra bytes, among which there are:
 *    - 1 tag byte (`0` for non-final chunks, `TAG_FINAL` for the final chunk)
 *    - 16 MAC bytes (for authentication, decryption will exit early if this auth fails!)
 *
 * The blob must be encrypted with its own random key, and the key should be wrapped with
 * the user's master key with an `ad` value of "blob_key", before sending it to the server
 *
 * Notes:
 * + The server should only see the wrapped key and the encrypted blob
 * + The wrapping IV is separate from the IV in the blob header
 */

const CHUNK_SIZE_BYTES = 64 * 1024;
const HEADER = 24; // crypto_secretstream_xchacha20poly1305_HEADERBYTES
const EXTRA = 17; // crypto_secretstream_xchacha20poly1305_ABYTES

/**
 * Takes the size in bytes (e.g. file size), and returns what the size
 * of the encrypted bytes will be, if it was a blob.
 *
 * It is the header, the plain bytes, and 17 extra bytes per chunk (at least one chunk).
 *
 * Example: 200,000 bytes give 24 + 200,000 + 4 × 17 = 200,092 bytes.
 *
 * @param {number} n The plain size in bytes
 * @returns {number} The encrypted size in bytes
 */
export const encryptedBlobSize = (n: number): number =>
  HEADER + n + EXTRA * Math.max(1, Math.ceil(n / CHUNK_SIZE_BYTES));

/**
 * Encrypts a blob with a new random key.
 *
 * 1. Make a key, and start a stream (its header goes first).
 * 2. Encrypt each 64 KiB chunk; the last one is marked final (an empty blob is one
 *    empty final chunk).
 *
 * Example: 200,000 bytes give 24 + 4 chunks (3 of 64 KiB, then the rest), each 17 bytes
 * longer: 200,092 bytes.
 *
 * @param {Uint8Array} plain The bytes (an image, already resized)
 * @returns {{ key: Uint8Array, data: Uint8Array }} The new key, and the encrypted blob
 */
export function encryptBlob(plain: Uint8Array) {
  /* Generate a 32-byte random key */
  const key = sodium.crypto_secretstream_xchacha20poly1305_keygen();

  /* Begin an encrypted stream, with a 24-byte header and the stream state */
  const { state, header } = sodium.crypto_secretstream_xchacha20poly1305_init_push(key);

  /* Define how many chunks we need for the blob, set a minimum of 1 chunk */
  const chunks = Math.max(1, Math.ceil(plain.length / CHUNK_SIZE_BYTES));

  /**
   * Allocate the bytes for the encrypted blob, where:
   *    len(blob) = len(header) + len(plaintext) + len(all tag bytes + all MAC bytes)
   *
   * Notes:
   *
   * - Since we are using a stream cipher, plaintext length == ciphertext length
   * - We allocate 1 tag byte and 16 MAC bytes, for each chunk here.
   *
   */
  const data = new Uint8Array(HEADER + plain.length + chunks * EXTRA);

  /* Write the header bytes (at the start) */
  data.set(header);

  /* Cursor/index used for writing the bytes on the stream */
  let at = HEADER;

  /* For each chunk, */
  for (let i = 0; i < chunks; i++) {
    /* Identify if its the last chunk, needed to mark the tag byte */
    const last = i === chunks - 1;

    /* Pick the correct tag value by identifying if this chunk is the last one or not */
    const tag = last ? sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL : 0;

    /* Encrypt the current chunk from the plaintext, with the tag attached */
    const part = sodium.crypto_secretstream_xchacha20poly1305_push(
      state,
      plain.subarray(i * CHUNK_SIZE_BYTES, (i + 1) * CHUNK_SIZE_BYTES),
      null,
      tag,
    );

    /* Write the encrypted bytes (also writes the tag + MAC bytes here) */
    data.set(part, at);

    /* Update the cursor/index */
    at += part.length;
  }
  return { key, data };
}

/**
 * Decrypts what `encryptBlob` made.
 *
 * @param {Uint8Array} data The encrypted blob
 * @param {Uint8Array} key Its key (see `unwrapBlobKey`)
 * @returns {Uint8Array} The plain bytes
 * @throws {Error} If the key is wrong, or the blob was changed, cut or reordered
 */
export function decryptBlob(data: Uint8Array, key: Uint8Array) {
  /* Initialize the stream state */
  const state = sodium.crypto_secretstream_xchacha20poly1305_init_pull(
    data.subarray(0, HEADER),
    key,
  );

  /* Allocate plaintext bytes (exclude header) */
  const plain = new Uint8Array(Math.max(0, data.length - HEADER));

  /* Keep track of the final size of the decrypted blob */
  let size = 0;

  /* As well as whether or not a chunk is the final one */
  let final = false;

  /* Starting after the header (offset), for each chunk, */
  for (let at = HEADER; at < data.length; at += CHUNK_SIZE_BYTES + EXTRA) {
    /**
     * Decrypt the chunk
     *
     * Here, each encrypted chunk is formed like this:
     * [ tag 1 B ][ ciphertext, same length as plaintext ][ MAC 16 B ]
     *
     * The `EXTRA` accounts for the (1+16)-bytes around the ciphertext
     */
    const res = sodium.crypto_secretstream_xchacha20poly1305_pull(
      state,
      data.subarray(at, at + CHUNK_SIZE_BYTES + EXTRA),
      null,
    );

    /* Upon MAC auth failure, we halt the decryption immediately and exit */
    if (!res) throw new Error("Blob can't be decrypted");

    /* Set the plaintext bytes at the correct offset */
    plain.set(res.message, size);

    /* Update the offset/index and final "tag" */
    size += res.message.length;
    final = res.tag === sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL;
  }
  if (!final) throw new Error("Blob is cut short");
  return plain.subarray(0, size);
}

/* Wraps a blob key with the master key (server must not have the unwrapped key!) */
export const wrapBlobKey = (key: Uint8Array, masterKey: Uint8Array) =>
  seal(key, masterKey, "blob_key");

/* Unwraps a wrapped blob key sent by the server in base64-encoded form */
export const unwrapBlobKey = (wrapped: string, iv: string, masterKey: Uint8Array) =>
  open(wrapped, iv, masterKey, "blob_key");

/**
 * The deduplication tag of a file.
 *
 * The deduplication tag, in this case, is a keyed hash (BLAKE2b) of its original bytes.
 * The key used is a subkey derived from the account's masterKey.
 * The `ctx` used for this derivation is "fmk_dedu".
 * This implies that deduplication occurs across the same account for multiple blobs,
 * but not across accounts.
 *
 * @param {Uint8Array} original The file as picked (before resizing)
 * @param {Uint8Array} masterKey The user's master key
 * @returns {string} The tag, as base64
 */
export function dedupTag(original: Uint8Array, masterKey: Uint8Array) {
  const key = sodium.crypto_kdf_derive_from_key(32, 3, "fmk_dedu", masterKey);
  try {
    return b64enc(sodium.crypto_generichash(32, original, key));
  } finally {
    sodium.memzero(key);
  }
}

/* SHA-256 of the encrypted bytes, as base64 (the server checks the upload with it) */
export const blobSha256 = (data: Uint8Array) => b64enc(sodium.crypto_hash_sha256(data));
