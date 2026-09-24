import type { FMKSession, LoginError } from "@/types/globals";
import sodium from "libsodium-wrappers-sumo";

await sodium.ready;

(() => {
  const API_BASE_URL: string = "http://localhost:8000/api/v1";
  const b64enc = (bytes: Uint8Array<ArrayBufferLike>) => {
    return sodium.to_base64(bytes, sodium.base64_variants.ORIGINAL);
  };
  const b64dec = (encodedString: string) => {
    return sodium.from_base64(encodedString as string, sodium.base64_variants.ORIGINAL);
  };
  const apiRequest = (endpoint: string, payload: object) => {
    return fetch(`${API_BASE_URL}${endpoint}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  };
  const login = async (username: string, password: string) => {
    const formDataObject = {
      username,
    };

    const rawPreloginResponse = await apiRequest("/prelogin", formDataObject);

    if (!rawPreloginResponse || rawPreloginResponse.status != 200) {
      console.error("[login][error]", "user not found");
      return Promise.reject({
        message: "user not found",
      } as LoginError);
    }

    const preLoginResponse = await rawPreloginResponse.json();

    console.log("[login]", "prelogin complete, procedding with next step");

    const masterSecret = generateMasterSecret(
      password,
      b64dec(preLoginResponse.kdf_salt),
      preLoginResponse.kdf_iterations,
      preLoginResponse.kdf_mem_kib,
      preLoginResponse.kdf_algo,
    );

    const authHash = generateAuthHash(masterSecret);

    const authHashEncoded = b64enc(authHash);

    console.log("[login]", "hash computed, attempting login");

    const loginData = {
      username,
      authHash: authHashEncoded,
    };

    const rawLoginResponse = await apiRequest("/login", loginData);

    if (!rawLoginResponse || rawLoginResponse.status != 200) {
      console.error("[login]", "wrong credentials");
      return Promise.reject({
        message: "wrong credentials",
      } as LoginError);
    }

    const loginResponse = await rawLoginResponse.json();

    // TODO: Process successful login (do sth with loginResponse)

    console.log("[login]", "login successful");
    console.log("[login]", JSON.stringify(loginResponse, null, 2));
    console.log("[login]", "Unsealing session ID...");

    // Decrypt the private key
    const stretchedKEKLength = 32;
    const stretchedKEK = sodium.crypto_kdf_derive_from_key(
      stretchedKEKLength,
      1,
      "fmk_encr",
      masterSecret,
    );
    const priv_key_x25519 = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      b64dec(loginResponse.encrypted_priv_key),
      null,
      b64dec(loginResponse.encrypted_priv_key_iv),
      stretchedKEK,
    );

    const unsealed_session_id: Uint8Array = sodium.crypto_box_seal_open(
      window.FMK.b64dec(loginResponse.sealed_session_id),
      b64dec(loginResponse.pub_key_x25519),
      priv_key_x25519,
    );

    // TODO: Store this as a cookie with:
    // `HttpOnly, Secure, SameSite=Lax (or Strict), and Path=/
    return Promise.resolve({
      session_id: unsealed_session_id,
    } as FMKSession);
  };

  /**
   * Generate the deterministic master secret from a password and KDF parameters
   *
   * @param {String} password Plaintext password, recieved from user input
   * @param {Uint8Array} kdf_salt Salt to be used for secret generation
   * @param {Number} kdf_iterations KDF Iterations to use (e.g. `sodium.crypto_pwhash_OPSLIMIT_MODERATE`)
   * @param {Number} kdf_mem_kib Memory limit for KDF in KB (e.g. `sodium.crypto_pwhash_MEMLIMIT_MODERATE`)
   * @param {Number} kdf_algo Algorithm to use (enum value, e.g. `sodium.crypto_pwhash_ALG_ARGON2ID13`)
   *
   * @returns {Uint8Array} The client-side master secret
   */
  const generateMasterSecret = (
    password: string,
    kdf_salt: Uint8Array,
    kdf_iterations: number,
    kdf_mem_kib: number,
    kdf_algo: number,
  ): Uint8Array => {
    // Key length in bytes
    const masterSecretLength = 32;

    const masterSecret = sodium.crypto_pwhash(
      masterSecretLength,
      password,
      kdf_salt,
      kdf_iterations,
      kdf_mem_kib,
      kdf_algo,
    );

    return masterSecret;
  };
  /**
   * Generate the hash of the auth key from the master secret
   *
   * @param {Uint8Array} masterSecret The deterministic client-side master secret
   *
   * @returns {Uint8Array} A 32-byte SHA-256 hash of the `authKey`
   */
  const generateAuthHash = (masterSecret: Uint8Array): Uint8Array => {
    // Key lengths in bytes
    const authKeyLength = 32;

    const authKey = sodium.crypto_kdf_derive_from_key(authKeyLength, 2, "fmk_auth", masterSecret);

    const authHash = sodium.crypto_hash_sha256(authKey);

    return authHash;
  };

  window.FMK = {
    b64enc,
    b64dec,
    api: {
      BASE_URL: API_BASE_URL,
      req: apiRequest,
    },
    auth: {
      login,
    },
    crypto: {
      generateMasterSecret,
      generateAuthHash,
    },
  };
  console.info("FMK initialized");
})();
