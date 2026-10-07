import sodium from "libsodium-wrappers-sumo";
import { b64enc, open, seal } from "./crypto";

/**
 * Encryption of blobs (images in knots). Each blob has its own random key. Its bytes are
 * encrypted in 64 KiB chunks with libsodium's secretstream (XChaCha20-Poly1305): each chunk is
 * authenticated, they stay in order, and the last one is marked, so a cut or reordered blob
 * fails to open. The key is wrapped with the master key (`ad` "blob_key") and kept by the
 * server next to the blob.
 *
 * A blob is: the 24-byte stream header, then the encrypted chunks (each 17 bytes longer).
 */

const CHUNK = 64 * 1024;
const HEADER = 24; // crypto_secretstream_xchacha20poly1305_HEADERBYTES
const EXTRA = 17; // crypto_secretstream_xchacha20poly1305_ABYTES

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
  const key = sodium.crypto_secretstream_xchacha20poly1305_keygen();
  const { state, header } = sodium.crypto_secretstream_xchacha20poly1305_init_push(key);
  const chunks = Math.max(1, Math.ceil(plain.length / CHUNK));
  const data = new Uint8Array(HEADER + plain.length + chunks * EXTRA);
  data.set(header);
  let at = HEADER;
  for (let i = 0; i < chunks; i++) {
    const last = i === chunks - 1;
    const tag = last ? sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL : 0;
    const part = sodium.crypto_secretstream_xchacha20poly1305_push(
      state,
      plain.subarray(i * CHUNK, (i + 1) * CHUNK),
      null,
      tag,
    );
    data.set(part, at);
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
  const state = sodium.crypto_secretstream_xchacha20poly1305_init_pull(
    data.subarray(0, HEADER),
    key,
  );
  const plain = new Uint8Array(Math.max(0, data.length - HEADER));
  let size = 0;
  let final = false;
  for (let at = HEADER; at < data.length; at += CHUNK + EXTRA) {
    const res = sodium.crypto_secretstream_xchacha20poly1305_pull(
      state,
      data.subarray(at, at + CHUNK + EXTRA),
      null,
    );
    if (!res) throw new Error("Blob can't be decrypted");
    plain.set(res.message, size);
    size += res.message.length;
    final = res.tag === sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL;
  }
  if (!final) throw new Error("Blob is cut short");
  return plain.subarray(0, size);
}

// Wraps a blob key with the master key, for the server to keep
export const wrapBlobKey = (key: Uint8Array, masterKey: Uint8Array) =>
  seal(key, masterKey, "blob_key");

// Opens a blob key the server kept (base64 fields, as it sends them)
export const unwrapBlobKey = (wrapped: string, iv: string, masterKey: Uint8Array) =>
  open(wrapped, iv, masterKey, "blob_key");

/**
 * The deduplication tag of a file: a keyed hash (BLAKE2b) of its original bytes. The same
 * file gives the same tag in one account; to the server, and to anyone else, it means
 * nothing (the key comes from the master key).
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

// SHA-256 of the encrypted bytes, as base64 (the server checks the upload with it)
export const blobSha256 = (data: Uint8Array) => b64enc(sodium.crypto_hash_sha256(data));

