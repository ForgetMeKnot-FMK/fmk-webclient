import type { FMKNewUserEncryptionDataEncoded, FMKNewUserEncryptionDataRaw } from "@/types/globals";
import sodium from "libsodium-wrappers-sumo";
import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import { checklistsFirst } from "../checklist"; // relative: the seed script imports this file too
import { pwhash } from "./kdf";
/**
 **************************************************************************************************
 ************************************ Base64 Encoding/Decoding ************************************
 **************************************************************************************************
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
 **************************************************************************************************
 ****************************************** Account Keys ******************************************
 **************************************************************************************************
 */

/**
 * Generates the keys, salts, hashes and IVs necessary to be computed by the client
 *
 * Needed for:
 * + Registration (also generates a master key)
 * + New password generation (uses existing master key)
 *
 * @param {string} password Plaintext password, from user input
 * @param {Uint8Array} [masterKey] The user's existing master key (provided during password change).
 *                                 If not provided, the function assumes its for registration,
 *                                 and creates a new master key
 *
 * @returns {FMKNewUserEncryptionDataEncoded} Encryption data pertaining to the user,
 *                                            generated client-side.
 *
 *                                             This includes the following (base64 encoded):
 *
 *                                             1. `authHash`
 *                                             2. `kdf_salt`
 *                                             3. `encrypted_master_key`
 *                                             4. `encrypted_master_key_iv`
 *                                             5. `pub_key_x25519`
 *                                             6. `encrypted_priv_key`
 *                                             7. `encrypted_priv_key_iv`
 */
const generateUserEncryptionData = async (
  password: string,
  masterKey?: Uint8Array,
): Promise<FMKNewUserEncryptionDataEncoded> => {
  /* Secrets made here MUST be wiped, once the encoded data is ready (see `wipe`) */
  const secrets: Uint8Array[] = [];
  try {
    return await makeUserEncryptionData(password, secrets, masterKey);
  } finally {
    wipe(...secrets);
  }
};

/**
 * The steps of `generateUserEncryptionData`
 *
 * Steps:
 * 1. Gather KDF parameters and generate a fresh salt for key derivation
 * 2. Generate a master secret (deterministic key derivation)
 * 3. Make split role-specific keys for encryption (`stretchedKEK`) and auth(`authKey`)
 * 4. Generate a fresh high-entropy master key (not derived), use existing key if provided
 * 5. Make a fresh nonce and wrap (encrypt) the master key
 * 6. Hash the auth key (for logins)
 * 7. Generate an asymmetric key-pair (X25519), i.e. public and private keys
 * 8. Make a fresh nonce and wrap (encrypt) the private key
 *
 * @param {string} password Plaintext password, from user input
 * @param {Uint8Array[]} secrets Collects the secrets to wipe afterwards
 * @param {Uint8Array} [existingMasterKey] The account's master key (for password change)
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
  const kdf_mem = sodium.crypto_pwhash_MEMLIMIT_MODERATE;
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
    kdf_mem,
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
   * Step 4: Generate the master key (not derived from anything else).
   * Should not be wiped when used during a password change.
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
  const { publicKey: pub_key_x25519, privateKey: priv_key_x25519 } = sodium.crypto_box_keypair();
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
 * @param {Number} kdf_mem Memory limit for KDF in bytes (e.g. `sodium.crypto_pwhash_MEMLIMIT_MODERATE`)
 * @param {Number} kdf_algo Algorithm to use (enum value, e.g. `sodium.crypto_pwhash_ALG_ARGON2ID13`)
 *
 * @returns {Promise<Uint8Array>} The client-side master secret (Argon2 runs in a worker, see kdf.ts)
 */
const generateMasterSecret = async (
  password: string,
  kdf_salt: Uint8Array,
  kdf_iterations: number,
  kdf_mem: number,
  kdf_algo: number,
): Promise<Uint8Array> => {
  // Key length in bytes
  const masterSecretLength = 32;

  const masterSecret = await pwhash(
    masterSecretLength,
    password,
    kdf_salt,
    kdf_iterations,
    kdf_mem,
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
 * Overwrites secrets with zeros once they are no longer needed (`sodium.memzero`)
 *
 * Wipes are needed for:
 * + The master secret
 * + The key-encryption key
 * + The auth key
 * + The private key
 *
 * Note: This is called during login and registration to narrow down the time for
 * which a secret sits in memory. This does not guarantee the removal of all copies
 * made by JS though.
 *
 * @param {...(Uint8Array | null | undefined)} secrets The secrets to wipe
 */
const wipe = (...secrets: (Uint8Array | null | undefined)[]) => {
  for (const s of secrets) if (s) sodium.memzero(s);
};

/**
 **************************************************************************************************
 ***************************************** Knot-specific ******************************************
 **************************************************************************************************
 */

/**
 * Arbitrary user-controlled attributes for a knot
 *
 * Contains things needed for the UI rendering, like the color, labels, etc.
 *
 * Note: The server does not care what is in this object, this is only for clients
 */
type KnotMeta = {
  /* knot card UI color */
  color: string | null;
  /* Whether the knot is pinned or not */
  pinned: boolean;
  /* sort order */
  order: number | null;
  /* tags are free-form strings, IDs not needed */
  tags: string[];
  /* label IDs, comes from user_attributes.knots.labels */
  labels: string[];
  /* category IDs, comes from user_attributes.knots.categories */
  category: string | null;
  /* Whether the knot belongs in the archive or not (keep other properties if it does) */
  archived: boolean;

  /**
   * Only for checklist-type knots,
   *
   * Used to define whether the checklist should move the "checked" items
   * below the "unchecked" items.
   *
   * If false, the checklist items do not get reordered upon marking items as "checked".
   */
  sortChecked: boolean;
  /**
   * Only for checklist-type knots,
   *
   * Used to define whether the checklist should group the "checked" items.
   *
   * Must have `sortChecked` set to true for this to be in effect.
   */
  groupChecked: boolean;
};

/**
 * Knot cover image
 *
 * Fields:
 * + Thumbnail blob ID
 * + Source image ID
 * + Thumbnail width (px)
 * + Thumbnail height (px)
 */
type KnotCover = { id: string; source: string; w: number; h: number };

/**
 * Arbitrary attributes/data set for the Knot by the client
 *
 * It is mainly to be used for rendering, such as the card title, preview text, etc.
 *
 * A knot's full data can be arbitrarily large, so it makes more sense if we use an object
 * with a smaller footprint for each knot, for only listing the knots in an index. Otherwise
 * it would strain the client's memory too much.
 *
 * The preview text and title are reconstructed each time the knot is edited.
 */
type KnotAttributesData = KnotMeta & { title: string; preview: string; cover: KnotCover | null };

/* Knot Attributes (row) as returned by the API in base64 encoded form */
type KnotAttributesRow = {
  knot_id: string;
  owner_id: string;
  data: string;
  data_iv: string;
  key_version: number;
  /* The user's revision when this row was last modified (needed for sync) */
  revision: number;
  updated_at: string;
};

/* Default (initial) values for KnotMeta */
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
 * Deep-clone the KnotMeta fields of a card or attributes object.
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

/* Utility function for getting all the (non-blank) lines in the markdown */
const lines = (md: string) => md.split("\n").filter((l) => l.trim());

/**
 * Markdown parser, needed for generating the title (for the card) from the knot text
 *
 * Note: HTML tags are treated as raw text, for XSS prevention
 */
const markdownParser = new MarkdownIt({ html: false });

/**
 * The plain text of an inline (markdown-it) token
 *
 * Notes:
 * + Newlines are preserved as '\n'
 * + For markdown, we have soft breaks and hard breaks
 * + Soft breaks are when we split a line but do not render a new line
 * + Hard breaks are lines which are rendered as a new line
 *
 * Examples:
 *
 * ```md
 * **Soft**
 * break here.
 * ```
 *
 * becomes:
 *
 * ```txt
 * Soft\nbreak here.
 * ```
 *
 * ```md
 * _A hard_<space><space>
 * break.
 * ```
 *
 * becomes:
 *
 * ```txt
 * A hard\nbreak.
 * ```
 *
 * ```md
 * _Also a hard_\
 * break.
 * ```
 *
 * becomes:
 *
 * ```txt
 * Also a hard\nbreak.
 * ```
 */
const inlineText = (t: Token): string =>
  (t.children ?? [])
    .map((c) =>
      c.type === "softbreak" || c.type === "hardbreak"
        ? "\n"
        : c.children
          ? inlineText(c)
          : c.content,
    )
    .join("");

/**
 * Syntax the rich editor adds that markdown-it doesn't know
 *
 * This includes:
 * + `:::name {attrs} :::` block lines
 * + a task's `[ ]`
 * + `==highlight==`
 * + `++underline++`
 * + `$math$`
 *
 * Note: There should be no spaces around the math expression in `$math$`
 */
const stripCustom = (text: string) =>
  text
    .replace(/:::\w*(?:\s*\{[^}]*\})?(?:\s*:::)?/g, " ")
    .replace(/^\s*\[[ xX]\]\s+/, "")
    .replace(/(==|\+\+)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/\$(?=\S)([^$\n]+?)(?<=\S)\$(?!\d)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The title of a knot
 *
 * The text of its first non-empty line, with all the markdown
 * markers taken out, with a max-length limit of 200 characters.
 *
 * Steps:
 * 1. Parse the Markdown (markdown-it) and extract their inline tokens.
 * 2. Go through each inline token's text line by line.
 * 3. Take out the rich editor's own syntax (see `stripCustom`).
 *
 * After this, the first line with the remaining text is the title.
 *
 * Example: "> **Big** ==news==\n\nmore" becomes "Big news".
 *
 * @param {string} md The knot's Markdown
 * @returns {string} The title ("" for an empty knot)
 */
const titleOf = (md: string): string => {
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
 * Adds text to the end of the line a knot's title comes from (see `titleOf`)
 *
 * Steps:
 * 1. Find the first line where the title appears.
 *    The text up to it contains a title (determined with titleOf),
 *    the text before it doesn't. Code blocks and `:::` lines before it
 *    are skipped using this principle.
 * 2. Add the provided text to the end of that line.
 *
 * Note: A knot without a title uses the provided text as its first line.
 *
 * Example: `markTitle("# Groceries\n\n- Eggs", " [COPY]")` gives
 * "# Groceries [COPY]\n\n- Eggs".
 *
 * @param {string} md The knot's Markdown
 * @param {string} text What to add (MUST HAVE its own leading space)
 * @returns {string} The Markdown with the text added
 */
const markTitle = (md: string, text: string): string => {
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!titleOf(lines.slice(0, i + 1).join("\n"))) continue;
    lines[i] = lines[i]!.replace(/\s*$/, text);
    return lines.join("\n");
  }
  return text.trim() + (md ? `\n\n${md}` : "");
};

/**
 * The preview on a knot's card
 *
 * Previews are generated from the non-empty lines after the title,
 * and are at most 300 characters long.
 *
 * Task lists show their unchecked items first, then:
 * "+ N checked items" (`checklistsFirst`).
 *
 * Example: "# Groceries\n\n- Eggs\n- Milk" gives "- Eggs\n- Milk".
 *
 * @param {string} md The knot's Markdown
 * @returns {string} The preview
 */
const previewOf = (md: string): string =>
  checklistsFirst(lines(md).slice(1))
    .join("\n")
    .replace(/^#+\s*/, "")
    .slice(0, 300);

/**
 * Encrypts with XChaCha20-Poly1305 and a new random nonce.
 *
 * `ad` defines the context of the data, e.g. "content" or "knot_key".
 * This separates each seal+unseal operation by how and where its used.
 *
 * @param {string | Uint8Array} plain The data to encrypt
 * @param {Uint8Array} key A 32-byte key (the master key or a knot key)
 * @param {string} ad The context for the data
 * @returns {{ data: string, iv: string }} The ciphertext and the nonce, as base64
 */
const seal = (
  plain: string | Uint8Array,
  key: Uint8Array,
  ad: string,
): { data: string; iv: string } => {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const data = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, nonce, key);
  return { data: b64enc(data), iv: b64enc(nonce) };
};

/**
 * Decrypts data encrypted with `seal`.
 *
 * @param {string} data The ciphertext, base64 encoded
 * @param {string} iv The nonce, base64 encoded
 * @param {Uint8Array} key The key it was sealed with
 * @param {string} ad The context for the data (must match the one used during `seal`)
 * @returns {Uint8Array} The plain data
 * @throws {Error} If the key, the nonce or `ad` don't match, or the data was changed
 */
const open = (data: string, iv: string, key: Uint8Array, ad: string): Uint8Array => {
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, b64dec(data), ad, b64dec(iv), key);
};

/**
 * Decrypts a knot's attributes row, also fills in what is not present in older rows.
 *
 * Steps:
 * 1. Decrypt `data` with the master key.
 * 2. Rows lacking the attributes or metadata are filled in with the default metadata.
 * 3. An older version of the code had rows with `pinOrder` (pinned knots only)
 *    and no `order`. They get `order = pinOrder`, or the last-edited time,
 *    which is how they were sorted.
 *    The next save of their attributes stores `order`.
 *
 * TODO: Remove the `order = pinOrder`, as it was only for migrating some older data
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
 * Decrypts a knot's wrapped key
 *
 * Note: The knot's key is sealed using the master key.
 *
 * @param {{ wrapped_knot_key: string, wrapped_knot_key_iv: string }} knot The knot from the server
 * @param {Uint8Array} masterKey The user's master key
 * @returns {Uint8Array} The knot key
 * @throws {Error} If it can't be decrypted
 */
const unwrapKnotKey = (
  knot: { wrapped_knot_key: string; wrapped_knot_key_iv: string },
  masterKey: Uint8Array,
): Uint8Array => {
  return open(knot.wrapped_knot_key, knot.wrapped_knot_key_iv, masterKey, "knot_key");
};

/**
 * Decrypts a knot's contents (Markdown) with its knot key.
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
 **************************************************************************************************
 **************************************** User Attributes *****************************************
 **************************************************************************************************
 */

/* Labels and categories of the user's knots. Knots reference them by ID */
type KnotLabel = { name: string; color: string | null };
type KnotCategory = { name: string; parentId: string | null; order: number };

/**
 * Knot metadata stored under a user
 *
 * Labels and Categories are created and stored as user attributes,
 * and only referenced with their IDs on Knot attributes.
 *
 * This is for client-use only.
 */
type UserAttributesData = {
  knots: {
    labels: Record<string, KnotLabel>;
    categories: Record<string, KnotCategory>;
  };
  /**
   * DaisyUI theme. Either picked by the user or `null`.
   * If its `null`, the theme is set to the default theme from the env var
   */
  theme: string | null;
};

/* User Attributes (row) as returned by the API in base64 encoded form */
type UserAttributesRow = {
  user_id: string;
  data: string;
  data_iv: string;
  key_version: number;
  revision: number;
  updated_at: string;
};

/* Default/initial values for user attributes */
const emptyUserAttributes = (): UserAttributesData => ({
  knots: { labels: {}, categories: {} },
  theme: null,
});

/**
 * Decrypts the user attributes row.
 *
 * Note: If any field is missing, default values are used to fill them in.
 *
 * TODO: We can remove migration code for older user attributes and knot attributes rows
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
 * Encrypts the user attributes for POST or PUT requests to `/user/attr`.
 *
 * @param {UserAttributesData} data The user attributes
 * @param {Uint8Array} masterKey The user's master key
 * @returns {{ data: string, data_iv: string }} The request body
 */
const encryptUserAttributes = (
  data: UserAttributesData,
  masterKey: Uint8Array,
): { data: string; data_iv: string } => {
  const { data: encrypted, iv } = seal(JSON.stringify(data), masterKey, "user_attributes");
  return { data: encrypted, data_iv: iv };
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
  wipe
};
export type {
  KnotAttributesData,
  KnotAttributesRow,
  KnotCategory,
  KnotCover,
  KnotLabel,
  KnotMeta,
  UserAttributesData,
  UserAttributesRow
};

