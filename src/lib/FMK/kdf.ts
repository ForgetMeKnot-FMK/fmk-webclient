import * as Comlink from "comlink";
import sodium from "libsodium-wrappers-sumo";
import type { KdfWorker } from "./kdf.worker";

/**
 * Argon2 (libsodium's crypto_pwhash) in a Web Worker, so the page keeps
 * responding during login and registration.
 *
 * 1. Start a worker for this call (Vite builds it as its own file, loaded only
 *    here).
 * 2. Run Argon2 there, and get the key back.
 * 3. Stop the worker: Argon2 makes it hold its memory (256 MiB with the
 *    settings accounts use), and it would keep that otherwise.
 *
 * Where workers can't run, it runs on the page, as before.
 *
 * @param {number} length The key's length in bytes
 * @param {string} password The password
 * @param {Uint8Array} salt The salt
 * @param {number} ops The number of passes (iterations)
 * @param {number} mem The memory to use, in bytes
 * @param {number} alg The algorithm (libsodium's enum value)
 * @returns {Promise<Uint8Array>} The key
 */
export async function pwhash(
  length: number,
  password: string,
  salt: Uint8Array,
  ops: number,
  mem: number,
  alg: number,
): Promise<Uint8Array> {
  if (typeof Worker === "undefined")
    return sodium.crypto_pwhash(length, password, salt, ops, mem, alg);
  const worker = new Worker(new URL("./kdf.worker.ts", import.meta.url), { type: "module" });
  try {
    return await Comlink.wrap<KdfWorker>(worker).derive(length, password, salt, ops, mem, alg);
  } finally {
    worker.terminate();
  }
}
