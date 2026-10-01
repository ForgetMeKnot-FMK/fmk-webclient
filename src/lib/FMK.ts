import { useSessionStore } from "@/stores/session";
import type {
  FMKNewUserEncryptionDataEncoded,
  FMKNewUserEncryptionDataRaw,
  FMKSession,
  LoginError,
} from "@/types/globals";
import sodium from "libsodium-wrappers-sumo";

const FMK = (() => {
  const API_BASE_URL: string = "http://localhost:8000/api/v1";

  const b64enc = (bytes: Uint8Array) => {
    return sodium.to_base64(bytes, sodium.base64_variants.ORIGINAL);
  };
  const b64enc_urlsafe = (bytes: Uint8Array) => {
    return sodium.to_base64(bytes, sodium.base64_variants.URLSAFE_NO_PADDING);
  };
  const b64dec = (encodedString: string) => {
    return sodium.from_base64(encodedString as string, sodium.base64_variants.ORIGINAL);
  };
  const b64dec_urlsafe = (encodedString: string) => {
    return sodium.from_base64(encodedString, sodium.base64_variants.URLSAFE_NO_PADDING);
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
  const register = async (name: string, username: string, password: string) => {
    const userEncryptionData = generateUserEncryptionData(password);
    const userData = {
      name,
      username,
      ...userEncryptionData,
    };

    const rawRegResponse = await apiRequest("/register", userData);

    if (!rawRegResponse || rawRegResponse.status != 201) {
      console.error("[reg]", "registration failed");
      return;
    }

    const _regResponse = await rawRegResponse.json();

    // TODO: Question - Should we do sth with regResponse?

    console.log("[reg]", "registration successful");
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

    const master_key = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      b64dec(loginResponse.encrypted_master_key),
      null,
      b64dec(loginResponse.encrypted_master_key_iv),
      stretchedKEK,
    );

    const unsealed_session_id: Uint8Array = sodium.crypto_box_seal_open(
      window.FMK.b64dec(loginResponse.sealed_session_id),
      b64dec(loginResponse.pub_key_x25519),
      priv_key_x25519,
    );

    return Promise.resolve({
      session_id: unsealed_session_id,
      master_key,
    } as FMKSession);
  };

  /**
   * Generates the keys, salts, hashes and IVs necessary to be computed by the client during registration
   *
   * @param {string} password Plaintext password, recieved from user input
   * @returns {Object} Encryption data pertaining to the user, generated client-side
   *
   *                    This includes the following (base64 encoded):
   *
   *                    (1) `authHash` (2) `kdf_salt` (3) `encrypted_master_key` and (4) `encrypted_master_key_iv`
   */
  const generateUserEncryptionData = (password: string): FMKNewUserEncryptionDataEncoded => {
    /**
     * Step 1: Gather params and generate salt
     */
    const PASSWORD = password;
    const kdf_salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES); // 16 bytes
    const kdf_iterations = sodium.crypto_pwhash_OPSLIMIT_MODERATE;
    const kdf_mem_kib = sodium.crypto_pwhash_MEMLIMIT_MODERATE;
    const kdf_algo = sodium.crypto_pwhash_ALG_ARGON2ID13;

    // Key lengths in bytes
    const masterSecretLength = 32;
    const stretchedKEKLength = 32;
    const authKeyLength = 32;
    const masterKeyLength = 32;

    /**
     * Step 2: Generate the master secret
     */
    const masterSecret = sodium.crypto_pwhash(
      masterSecretLength,
      PASSWORD,
      kdf_salt,
      kdf_iterations,
      kdf_mem_kib,
      kdf_algo,
    );

    /**
     * Step 3: Make the split role-specific keys (enc, auth)
     */
    const stretchedKEK = sodium.crypto_kdf_derive_from_key(
      stretchedKEKLength,
      1,
      "fmk_encr",
      masterSecret,
    );
    const authKey = sodium.crypto_kdf_derive_from_key(authKeyLength, 2, "fmk_auth", masterSecret);

    /**
     * Step 4: Generate the master key (not derived from anything else)
     */
    const masterKey = sodium.randombytes_buf(masterKeyLength);

    /**
     * Step 5: Wrap the master key for storage
     */
    const encrypted_master_key_iv = sodium.randombytes_buf(
      sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES,
    );
    const encrypted_master_key = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      masterKey,
      null,
      null,
      encrypted_master_key_iv,
      stretchedKEK,
    );

    /**
     * Step 6: Generate auth key hash (for logins)
     */
    const authHash = sodium.crypto_hash_sha256(authKey);

    /**
     * Step 7: Generate asymmetric keypair (X25519)
     */
    const { publicKey: pub_key_x25519, privateKey: priv_key_x25519 } = sodium.crypto_box_keypair(); // both 32 bytes

    // TODO: send pub_key_x25519 to server; wrap priv_key_x25519 under masterKey (next step, later)

    /**
     * Step 8: Wrap the private key for storage
     */
    const encrypted_priv_key_iv = sodium.randombytes_buf(
      sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES,
    );
    const encrypted_priv_key = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      priv_key_x25519,
      null,
      null,
      encrypted_priv_key_iv,
      stretchedKEK,
    );

    const generatedData: FMKNewUserEncryptionDataRaw = {
      authHash,
      kdf_salt,
      encrypted_master_key,
      encrypted_master_key_iv,
      pub_key_x25519,
      encrypted_priv_key,
      encrypted_priv_key_iv,
    };

    const encodedData: FMKNewUserEncryptionDataEncoded = {
      authHash: b64enc(generatedData.authHash),
      kdf_salt: b64enc(generatedData.kdf_salt),
      encrypted_master_key: b64enc(generatedData.encrypted_master_key),
      encrypted_master_key_iv: b64enc(generatedData.encrypted_master_key_iv),
      pub_key_x25519: b64enc(generatedData.pub_key_x25519),
      encrypted_priv_key: b64enc(generatedData.encrypted_priv_key),
      encrypted_priv_key_iv: b64enc(generatedData.encrypted_priv_key_iv),
    };

    return encodedData;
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

  const encryptString = (payload: string) => {
    const session = useSessionStore();
    const iv: Uint8Array = sodium.randombytes_buf(
      sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES,
    );
    const masterKey = session.masterKey as Uint8Array;
    const data: Uint8Array = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      payload,
      null,
      null,
      iv,
      masterKey,
    );

    return {
      data,
      iv,
    };
  };
  const decryptString = (data: Uint8Array, iv: Uint8Array): string => {
    const session = useSessionStore();
    const masterKey = session.masterKey as Uint8Array;
    const payload = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      data,
      null,
      iv,
      masterKey,
    );
    return new TextDecoder().decode(payload);
  };

  window.FMK = {
    b64enc,
    b64enc_urlsafe,
    b64dec,
    b64dec_urlsafe,
    api: {
      BASE_URL: API_BASE_URL,
      req: apiRequest,
    },
    auth: {
      login,
      register,
    },
    crypto: {
      generateMasterSecret,
      generateAuthHash,
      encryptString,
      decryptString,
    },
  };
  console.info("FMK initialized");
  return window.FMK;
})();

export { FMK };
