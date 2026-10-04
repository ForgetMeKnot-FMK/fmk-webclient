import { useSessionStore } from "@/stores/session";
import type {
  FMKNewUserEncryptionDataEncoded,
  FMKNewUserEncryptionDataRaw,
} from "@/types/globals";
import sodium from "libsodium-wrappers-sumo";

/**
 * Encoding
 */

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

/**
 * Account keys
 */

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

/**
 * Master-key helpers
 */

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

/**
 * Knots
 */

// User-controlled attributes
type KnotMeta = {
  color: string | null;
  pinned: boolean;
  // Position within its section (pinned / others), higher first; null only before the first save
  order: number | null;
  tags: string[]; // free-form
  labels: string[]; // label ids (user_attributes.knots.labels)
  category: string | null; // category id (user_attributes.knots.categories)
};

// Client-only JSON, encrypted under the master key into knot_attributes.data
type KnotAttributesData = KnotMeta & { title: string; preview: string };

// knot_attributes row as returned by the server ([]byte fields base64-encoded)
type KnotAttributesRow = {
  knot_id: string;
  owner_id: string;
  data: string;
  data_iv: string;
  key_version: number;
  // The user's revision when this row was last written
  revision: number;
  updated_at: string;
};

const DEFAULT_META: KnotMeta = {
  color: null,
  pinned: false,
  order: null,
  tags: [],
  labels: [],
  category: null,
};

// Only the KnotMeta fields of a card or attributes object (copies the arrays)
const metaOf = (m: KnotMeta): KnotMeta => ({
  color: m.color,
  pinned: m.pinned,
  order: m.order,
  tags: [...m.tags],
  labels: [...m.labels],
  category: m.category,
});

const lines = (md: string) => md.split("\n").filter((l) => l.trim());
// Title = first non-empty line, without heading markers
const titleOf = (md: string) => (lines(md)[0] ?? "").replace(/^#+\s*/, "").slice(0, 200);
// Preview = the text after the title, for list cards
const previewOf = (md: string) =>
  lines(md)
    .slice(1)
    .join("\n")
    .replace(/^#+\s*/, "")
    .slice(0, 300);

// XChaCha20-Poly1305 with a random nonce; `ad` binds the ciphertext to its field
const seal = (plain: string | Uint8Array, key: Uint8Array, ad: string) => {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const data = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, nonce, key);
  return { data: b64enc(data), iv: b64enc(nonce) };
};

// Inverse of seal(); throws if the key, nonce, or `ad` don't match
const open = (data: string, iv: string, key: Uint8Array, ad: string) => {
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, b64dec(data), ad, b64dec(iv), key);
};

// Older rows have `pinOrder` (pinned only) and no `order`: those keep their position, as the
// last-edited time (how unsorted knots were ordered); the next attributes save stores it.
// Rows from before tags, labels and categories get empty ones
const decryptAttributes = (row: KnotAttributesRow, masterKey: Uint8Array): KnotAttributesData => {
  const { pinOrder, ...data } = JSON.parse(
    sodium.to_string(open(row.data, row.data_iv, masterKey, "knot_attributes")),
  ) as Partial<KnotAttributesData> & { pinOrder?: number | null };
  return {
    ...DEFAULT_META,
    title: "",
    preview: "",
    ...data,
    tags: data.tags ?? [],
    labels: data.labels ?? [],
    category: data.category ?? null,
    order: data.order ?? pinOrder ?? Date.parse(row.updated_at),
  };
};

const unwrapKnotKey = (
  knot: { wrapped_knot_key: string; wrapped_knot_key_iv: string },
  masterKey: Uint8Array,
) => {
  return open(knot.wrapped_knot_key, knot.wrapped_knot_key_iv, masterKey, "knot_key");
};

const decryptContent = (
  knot: { encrypted_content: string; encrypted_content_iv: string },
  knotKey: Uint8Array,
) => {
  return sodium.to_string(
    open(knot.encrypted_content, knot.encrypted_content_iv, knotKey, "content"),
  );
};

/**
 * User attributes
 */

// Labels and categories of the user's knots (no UI yet). Knots point to them by id
type KnotLabel = { name: string; color: string | null };
type KnotCategory = { name: string; parentId: string | null; order: number };

// Client-only JSON, encrypted under the master key into user_attributes.data.
// Shared by all the user's devices (editor settings are per device, see stores/settings.ts)
type UserAttributesData = {
  knots: {
    labels: Record<string, KnotLabel>;
    categories: Record<string, KnotCategory>;
  };
};

// user_attributes row as returned by the server ([]byte fields base64-encoded)
type UserAttributesRow = {
  user_id: string;
  data: string;
  data_iv: string;
  key_version: number;
  revision: number;
  updated_at: string;
};

const emptyUserAttributes = (): UserAttributesData => ({ knots: { labels: {}, categories: {} } });

// Missing fields (from an older client) get their empty defaults
const decryptUserAttributes = (row: UserAttributesRow, masterKey: Uint8Array): UserAttributesData => {
  const data = JSON.parse(
    sodium.to_string(open(row.data, row.data_iv, masterKey, "user_attributes")),
  ) as Partial<UserAttributesData>;
  const empty = emptyUserAttributes();
  return { ...data, knots: { ...empty.knots, ...data.knots } };
};

const encryptUserAttributes = (data: UserAttributesData, masterKey: Uint8Array) => {
  const { data: encrypted, iv } = seal(JSON.stringify(data), masterKey, "user_attributes");
  return { data: encrypted, data_iv: iv };
};

export type {
  KnotAttributesData,
  KnotAttributesRow,
  KnotCategory,
  KnotLabel,
  KnotMeta,
  UserAttributesData,
  UserAttributesRow,
};
export {
  b64dec,
  b64dec_urlsafe,
  b64enc,
  b64enc_urlsafe,
  decryptAttributes,
  decryptContent,
  decryptString,
  decryptUserAttributes,
  DEFAULT_META,
  emptyUserAttributes,
  encryptString,
  encryptUserAttributes,
  generateAuthHash,
  generateMasterSecret,
  generateUserEncryptionData,
  metaOf,
  open,
  previewOf,
  seal,
  titleOf,
  unwrapKnotKey,
};
