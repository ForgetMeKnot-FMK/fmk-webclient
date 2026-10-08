import type {
  FMKNewUserEncryptionDataEncoded,
  FMKNewUserEncryptionDataRaw,
} from "@/types/globals";
import sodium from "libsodium-wrappers-sumo";
import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import { checklistsFirst } from "../checklist"; // relative: the seed script imports this file too
import { pwhash } from "./kdf";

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
 * Generates the keys, salts, hashes and IVs necessary to be computed by the client during registration,
 * and for a new password (with the master key the account already has)
 *
 * @param {string} password Plaintext password, recieved from user input
 * @param {Uint8Array} [masterKey] A password change: the account's master key, wrapped again (and
 *                                 not wiped). Without it, a new random one (registration)
 * @returns {Object} Encryption data pertaining to the user, generated client-side
 *
 *                    This includes the following (base64 encoded):
 *
 *                    (1) `authHash` (2) `kdf_salt` (3) `encrypted_master_key` and (4) `encrypted_master_key_iv`
 */
const generateUserEncryptionData = async (
  password: string,
  masterKey?: Uint8Array,
): Promise<FMKNewUserEncryptionDataEncoded> => {
  // Secrets made here, wiped once the encoded data is ready (see `wipe`)
  const secrets: Uint8Array[] = [];
  try {
    return await makeUserEncryptionData(password, secrets, masterKey);
  } finally {
    wipe(...secrets);
  }
};

/**
 * The steps of `generateUserEncryptionData`. Every secret it makes is pushed to
 * `secrets`, so the caller can wipe them, also when a step fails.
 *
 * @param {string} password Plaintext password, from user input
 * @param {Uint8Array[]} secrets Collects the secrets to wipe afterwards
 * @param {Uint8Array} [existingMasterKey] The account's master key (a password change)
 * @returns {Promise<FMKNewUserEncryptionDataEncoded>} The encoded data for `/register`
 */
const makeUserEncryptionData = async (
  password: string,
  secrets: Uint8Array[],
  existingMasterKey?: Uint8Array,
): Promise<FMKNewUserEncryptionDataEncoded> => {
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
  const masterSecret = await pwhash(
    masterSecretLength,
    PASSWORD,
    kdf_salt,
    kdf_iterations,
    kdf_mem_kib,
    kdf_algo,
  );
  secrets.push(masterSecret);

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
  secrets.push(stretchedKEK, authKey);

  /**
   * Step 4: Generate the master key (not derived from anything else). It is not kept: the user
   * logs in after registering, which unwraps it again. A password change keeps the account's
   * one: it is still in use, so it isn't wiped
   */
  const masterKey = existingMasterKey ?? sodium.randombytes_buf(masterKeyLength);
  if (!existingMasterKey) secrets.push(masterKey);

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
  secrets.push(priv_key_x25519);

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
 * @returns {Promise<Uint8Array>} The client-side master secret (Argon2 runs in a worker, see kdf.ts)
 */
const generateMasterSecret = async (
  password: string,
  kdf_salt: Uint8Array,
  kdf_iterations: number,
  kdf_mem_kib: number,
  kdf_algo: number,
): Promise<Uint8Array> => {
  // Key length in bytes
  const masterSecretLength = 32;

  const masterSecret = await pwhash(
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
  try {
    return sodium.crypto_hash_sha256(authKey);
  } finally {
    wipe(authKey);
  }
};

/**
 * Overwrites secrets with zeros once they are no longer needed
 * (`sodium.memzero`): the master secret, the key-encryption key, the auth key
 * and the private key, during login and registration.
 *
 * This narrows the time a secret sits in memory. It can't remove every copy:
 * JavaScript may keep copies the app can't reach, and strings (like the
 * password) can't be overwritten at all.
 *
 * Example: after `wipe(key)`, `key` holds only zeros.
 *
 * @param {...(Uint8Array | null | undefined)} secrets The secrets to wipe (empty ones are skipped)
 */
const wipe = (...secrets: (Uint8Array | null | undefined)[]) => {
  for (const s of secrets) if (s) sodium.memzero(s);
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
  // In the archive: out of the index (and search) unless asked for; keeps its category and labels
  archived: boolean;
  // Checklists (see docs/plans/knot-types.md): ticking moves an item below the unticked ones
  sortChecked: boolean;
  // ...and the ticked ones fold under "N checked items" (only with sortChecked)
  groupChecked: boolean;
};

// A knot's cover on its card: a thumbnail blob (`id`, WebP) made from its first image
// (`source`, a blob id), and the thumbnail's size in pixels
type KnotCover = { id: string; source: string; w: number; h: number };

// Client-only JSON, encrypted under the master key into knot_attributes.data. `title`,
// `preview` and `cover` come from the knot's content
type KnotAttributesData = KnotMeta & { title: string; preview: string; cover: KnotCover | null };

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
  archived: false,
  sortChecked: false,
  groupChecked: false,
};

/**
 * Copies only the KnotMeta fields of a card or an attributes object. The arrays
 * are copied too, so changing the copy never changes the card.
 *
 * @param {KnotMeta} m A card, an attributes object, or a KnotMeta
 * @returns {KnotMeta} A new KnotMeta
 */
const metaOf = (m: KnotMeta): KnotMeta => ({
  color: m.color,
  pinned: m.pinned,
  order: m.order,
  tags: [...m.tags],
  labels: [...m.labels],
  category: m.category,
  archived: m.archived,
  sortChecked: m.sortChecked,
  groupChecked: m.sortChecked && m.groupChecked,
});

const lines = (md: string) => md.split("\n").filter((l) => l.trim());

// Only parses (for titles): standard Markdown, raw HTML kept as text
const markdownParser = new MarkdownIt({ html: false });

// The text of an inline token: its words without any markers (an image gives its alt text).
// Line breaks stay "\n"
const inlineText = (t: Token): string =>
  (t.children ?? [])
    .map((c) =>
      c.type === "softbreak" || c.type === "hardbreak" ? "\n" : c.children ? inlineText(c) : c.content,
    )
    .join("");

// Syntax the rich editor adds that markdown-it doesn't know: `:::name {attrs} :::` block lines,
// a task's `[ ]`, `==highlight==`, `++underline++` and `$math$` (no space inside the `$`s, so
// "$5 and $6" stays)
const stripCustom = (text: string) =>
  text
    .replace(/:::\w*(?:\s*\{[^}]*\})?(?:\s*:::)?/g, " ")
    .replace(/^\s*\[[ xX]\]\s+/, "")
    .replace(/(==|\+\+)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/\$(?=\S)([^$\n]+?)(?<=\S)\$(?!\d)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The title of a knot: the text of its first block that has any, with every
 * Markdown marker taken out, at most 200 characters.
 *
 * 1. Parse the Markdown (markdown-it). Headings, quotes, list items, table
 *    cells and paragraphs each have their text in an inline token. Code
 *    blocks have none, so they are skipped.
 * 2. Go through each inline token's text line by line: emphasis, links and
 *    code marks are already gone.
 * 3. Take out the rich editor's own syntax (see `stripCustom`). The first
 *    line with text left is the title, so a `:::details` line is skipped.
 *
 * Example: "> **Big** ==news==\n\nmore" gives "Big news".
 *
 * @param {string} md The knot's Markdown
 * @returns {string} The title ("" for an empty knot)
 */
const titleOf = (md: string) => {
  for (const t of markdownParser.parse(md, {})) {
    if (t.type !== "inline") continue;
    for (const line of inlineText(t).split("\n")) {
      const text = stripCustom(line);
      if (text) return text.slice(0, 200);
    }
  }
  return "";
};
/**
 * Adds text to the end of the line a knot's title comes from (see `titleOf`),
 * in the Markdown itself, so the title shows it everywhere.
 *
 * 1. Find the first line where the title appears: the text up to it has a
 *    title, the text before it doesn't. Code blocks and `:::` lines before it
 *    are skipped this way.
 * 2. Add the text at the end of that line.
 * 3. A knot without a title gets the text as its first line.
 *
 * Example: `markTitle("# Groceries\n\n- Eggs", " [COPY]")` gives
 * "# Groceries [COPY]\n\n- Eggs".
 *
 * @param {string} md The knot's Markdown
 * @param {string} text What to add (with its own leading space)
 * @returns {string} The Markdown with the text added
 */
const markTitle = (md: string, text: string) => {
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!titleOf(lines.slice(0, i + 1).join("\n"))) continue;
    lines[i] = lines[i]!.replace(/\s*$/, text);
    return lines.join("\n");
  }
  return text.trim() + (md ? `\n\n${md}` : "");
};

/**
 * The preview on a knot's card: the non-empty lines after the title, at most
 * 300 characters. Task lists show their unticked items first, then
 * "+ N checked items" (`checklistsFirst`).
 *
 * Example: "# Groceries\n\n- Eggs\n- Milk" gives "- Eggs\n- Milk".
 *
 * @param {string} md The knot's Markdown
 * @returns {string} The preview
 */
const previewOf = (md: string) =>
  checklistsFirst(lines(md).slice(1))
    .join("\n")
    .replace(/^#+\s*/, "")
    .slice(0, 300);

/**
 * Encrypts with XChaCha20-Poly1305 and a new random nonce.
 *
 * `ad` names the field the data belongs to (for example "content" or
 * "knot_key"). It is not stored, but `open` needs the same one, so data can't be
 * moved to another field without being noticed.
 *
 * @param {string | Uint8Array} plain The data to encrypt
 * @param {Uint8Array} key A 32-byte key (the master key or a knot key)
 * @param {string} ad The field's name
 * @returns {{ data: string, iv: string }} The ciphertext and the nonce, as base64
 */
const seal = (plain: string | Uint8Array, key: Uint8Array, ad: string) => {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const data = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, nonce, key);
  return { data: b64enc(data), iv: b64enc(nonce) };
};

/**
 * Decrypts what `seal` made.
 *
 * @param {string} data The ciphertext, as base64
 * @param {string} iv The nonce, as base64
 * @param {Uint8Array} key The key it was sealed with
 * @param {string} ad The field's name it was sealed with
 * @returns {Uint8Array} The plain data
 * @throws {Error} If the key, the nonce or `ad` don't match, or the data was changed
 */
const open = (data: string, iv: string, key: Uint8Array, ad: string) => {
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, b64dec(data), ad, b64dec(iv), key);
};

/**
 * Decrypts a knot's attributes row, and fills in what older rows lack.
 *
 * 1. Decrypt `data` with the master key.
 * 2. Rows from before tags, labels, categories, the archive, the checklist
 *    toggles and covers get empty ones (not archived, toggles off, no cover).
 * 3. Older rows have `pinOrder` (pinned knots only) and no `order`. They get
 *    `order = pinOrder`, or the last-edited time, which is how they were sorted.
 *    The next save of their attributes stores `order`.
 *
 * @param {KnotAttributesRow} row The row from the server
 * @param {Uint8Array} masterKey The user's master key
 * @returns {KnotAttributesData} The attributes, with every field set
 * @throws {Error} If the row can't be decrypted
 */
const decryptAttributes = (row: KnotAttributesRow, masterKey: Uint8Array): KnotAttributesData => {
  const { pinOrder, ...data } = JSON.parse(
    sodium.to_string(open(row.data, row.data_iv, masterKey, "knot_attributes")),
  ) as Partial<KnotAttributesData> & { pinOrder?: number | null };
  return {
    ...DEFAULT_META,
    title: "",
    preview: "",
    cover: null,
    ...data,
    tags: data.tags ?? [],
    labels: data.labels ?? [],
    category: data.category ?? null,
    order: data.order ?? pinOrder ?? Date.parse(row.updated_at),
  };
};

/**
 * Decrypts a knot's own key, which is stored sealed under the master key.
 *
 * @param {{ wrapped_knot_key: string, wrapped_knot_key_iv: string }} knot The knot from the server
 * @param {Uint8Array} masterKey The user's master key
 * @returns {Uint8Array} The knot key
 * @throws {Error} If it can't be decrypted
 */
const unwrapKnotKey = (
  knot: { wrapped_knot_key: string; wrapped_knot_key_iv: string },
  masterKey: Uint8Array,
) => {
  return open(knot.wrapped_knot_key, knot.wrapped_knot_key_iv, masterKey, "knot_key");
};

/**
 * Decrypts a knot's Markdown with its knot key.
 *
 * @param {{ encrypted_content: string, encrypted_content_iv: string }} knot The knot from the server
 * @param {Uint8Array} knotKey The knot's key (see `unwrapKnotKey`)
 * @returns {string} The Markdown
 * @throws {Error} If it can't be decrypted
 */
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

// Labels and categories of the user's knots. Knots point to them by id
type KnotLabel = { name: string; color: string | null };
type KnotCategory = { name: string; parentId: string | null; order: number };

// Client-only JSON, encrypted under the master key into user_attributes.data.
// Shared by all the user's devices (editor settings are per device, see stores/settings.ts)
type UserAttributesData = {
  knots: {
    labels: Record<string, KnotLabel>;
    categories: Record<string, KnotCategory>;
  };
  // The DaisyUI theme the user picked; null: the app's default (VITE_DEFAULT_THEME)
  theme: string | null;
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

const emptyUserAttributes = (): UserAttributesData => ({
  knots: { labels: {}, categories: {} },
  theme: null,
});

/**
 * Decrypts the user attributes row. Fields that an older client didn't write
 * get their empty defaults.
 *
 * @param {UserAttributesRow} row The row from the server
 * @param {Uint8Array} masterKey The user's master key
 * @returns {UserAttributesData} The user attributes
 * @throws {Error} If the row can't be decrypted
 */
const decryptUserAttributes = (
  row: UserAttributesRow,
  masterKey: Uint8Array,
): UserAttributesData => {
  const data = JSON.parse(
    sodium.to_string(open(row.data, row.data_iv, masterKey, "user_attributes")),
  ) as Partial<UserAttributesData>;
  const empty = emptyUserAttributes();
  return { ...data, knots: { ...empty.knots, ...data.knots }, theme: data.theme ?? null };
};

/**
 * Encrypts the user attributes for `POST` / `PUT /user/attr`.
 *
 * @param {UserAttributesData} data The user attributes
 * @param {Uint8Array} masterKey The user's master key
 * @returns {{ data: string, data_iv: string }} The request body
 */
const encryptUserAttributes = (data: UserAttributesData, masterKey: Uint8Array) => {
  const { data: encrypted, iv } = seal(JSON.stringify(data), masterKey, "user_attributes");
  return { data: encrypted, data_iv: iv };
};

export type {
  KnotAttributesData,
  KnotCover,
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
  decryptUserAttributes,
  DEFAULT_META,
  emptyUserAttributes,
  encryptUserAttributes,
  generateAuthHash,
  generateMasterSecret,
  generateUserEncryptionData,
  markTitle,
  metaOf,
  open,
  previewOf,
  seal,
  titleOf,
  unwrapKnotKey,
  wipe,
};
