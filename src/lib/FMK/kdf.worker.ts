import * as Comlink from "comlink";
import sodium from "libsodium-wrappers-sumo";

/**
 * Runs Argon2 (libsodium's crypto_pwhash) off the page.
 * This is done so that the page doesn't freeze while it works.
 * Called through Comlink from kdf.ts
 */
const kdf = {
  /**
   * Derives a key from a password with Argon2.
   *
   * @param {number} length The key's length in bytes
   * @param {string} password The password
   * @param {Uint8Array} salt The salt
   * @param {number} ops The number of passes (iterations)
   * @param {number} mem The memory to use, in bytes
   * @param {number} alg The algorithm (libsodium's enum value)
   * @returns {Promise<Uint8Array>} The key (moved to the page, not copied)
   */
  async derive(
    length: number,
    password: string,
    salt: Uint8Array,
    ops: number,
    mem: number,
    alg: number,
  ): Promise<Uint8Array> {
    await sodium.ready;
    const key = sodium.crypto_pwhash(length, password, salt, ops, mem, alg);
    return Comlink.transfer(key, [key.buffer]);
  },
};

export type KdfWorker = typeof kdf;
Comlink.expose(kdf);
