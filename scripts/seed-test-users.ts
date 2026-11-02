/**
 * Creates and seeds the manual-testing accounts (test0 to test8) against the real API.
 * Special cases:
 *
 * + test6 and test7 adds knots of every type
 *   (images, SVGs, several images, checklists), which needs
 *   ImageMagick (`magick`) to make the images.
 *
 * + test8 adds knots with YouTube embeds.
 *
 * Idempotent: existing users are logged into, and only seeded when they have no knots.
 *
 * Seeded knots also have tags, labels and a category.
 * The labels and categories themselves are saved in the user's user_attributes.
 *
 *   bun run seed:test-users            # create + seed whatever is missing
 *   bun run seed:test-users --reset    # delete the test users' knots, then reseed
 *
 * Uses the same crypto scheme as src/lib/FMK (register, login, knot/attribute sealing).
 * This is kept as a standalone script because the app's modules depend on Pinia stores.
 */
import sodium from "libsodium-wrappers-sumo";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// The app's own helpers (no Pinia): titles, previews, sealing, and blob encryption
import { blobSha256, dedupTag, encryptBlob, wrapBlobKey } from "../src/lib/FMK/blobs";
import { previewOf as appPreviewOf, titleOf as appTitleOf, seal } from "../src/lib/FMK/crypto";

const PASSWORD = "test1234";
const BASE_URL = `${process.env.VITE_API_BASE_URL}/api/v1`;
const RESET = process.argv.includes("--reset");

// `types`: knots of every type (images, SVGs, several images, checklists...), see TYPED_NOTES.
// `embeds`: knots with YouTube embeds, see EMBED_NOTES
type Seed = { count: number; pinned: number; colors: boolean; types?: boolean; embeds?: boolean };
const USERS: { name: string; username: string; seed: Seed }[] = [
  { name: "Test Zero", username: "test0", seed: { count: 0, pinned: 0, colors: false } },
  { name: "Test One", username: "test1", seed: { count: 3, pinned: 0, colors: false } },
  { name: "Test Two", username: "test2", seed: { count: 18, pinned: 0, colors: false } },
  { name: "Test Three", username: "test3", seed: { count: 18, pinned: 4, colors: false } },
  { name: "Test Four", username: "test4", seed: { count: 18, pinned: 4, colors: true } },
  { name: "Test Five", username: "test5", seed: { count: 200, pinned: 12, colors: true } },
  {
    name: "Test Six",
    username: "test6",
    seed: { count: 18, pinned: 3, colors: true, types: true },
  },
  {
    name: "Test Seven",
    username: "test7",
    seed: { count: 120, pinned: 10, colors: true, types: true },
  },
  {
    name: "Test Eight",
    username: "test8",
    seed: { count: 10, pinned: 2, colors: true, embeds: true },
  },
];

// Same names as KNOT_COLORS in src/lib/FMK/colors.ts
const COLORS = ["primary", "secondary", "accent", "info", "success", "warning", "error"];

// Labels and categories (saved in user_attributes.knots), by a readable key. The app refers to
// them by id; each seeded user gets fresh random ids
const LABELS = {
  work: { name: "Work", color: "info" },
  personal: { name: "Personal", color: "success" },
  home: { name: "Home", color: "warning" },
  ideas: { name: "Ideas", color: "accent" },
  urgent: { name: "Urgent", color: "error" },
};
// Nested: `parent` is another key here; `order` sorts siblings
const CATEGORIES: Record<string, { name: string; parent: string | null; order: number }> = {
  life: { name: "Life", parent: null, order: 0 },
  food: { name: "Food", parent: "life", order: 0 },
  travel: { name: "Travel", parent: "life", order: 1 },
  projects: { name: "Projects", parent: null, order: 1 },
  fmk: { name: "ForgetMeKnot", parent: "projects", order: 0 },
  reading: { name: "Reading", parent: null, order: 2 },
  photos: { name: "Photos", parent: null, order: 3 },
  sketches: { name: "Sketches", parent: "photos", order: 0 },
  lists: { name: "Lists", parent: null, order: 4 },
};
type Note = {
  md: string;
  tags: string[];
  labels: (keyof typeof LABELS)[];
  category: string | null;
};

// Varied lengths, so the masonry index has cards of different heights
const NOTES: Note[] = [
  {
    md: "# Groceries\n\n- Eggs\n- Milk\n- Coffee beans\n- Spinach\n- Tortillas",
    tags: ["shopping", "food"],
    labels: ["home"],
    category: "food",
  },
  {
    md: "# Weekend plan\n\nHike on Saturday morning, then laundry. Call mom on Sunday.",
    tags: ["weekend"],
    labels: ["personal"],
    category: "life",
  },
  {
    md: "# Book list\n\n1. The Left Hand of Darkness\n2. Piranesi\n3. Project Hail Mary\n4. Dune Messiah",
    tags: ["books", "reading-list"],
    labels: ["personal"],
    category: "reading",
  },
  {
    md: "Quick thought: the autosave status could fade out after a few seconds.",
    tags: ["ux"],
    labels: ["ideas"],
    category: "fmk",
  },
  {
    md: "# Meeting notes\n\n**Attendees:** Sam, Priya, Lee\n\n- Ship the index redesign\n- Move the visualizer behind a dev flag\n- Next sync on Thursday",
    tags: ["meeting", "team"],
    labels: ["work"],
    category: "fmk",
  },
  {
    md: "# Recipe: Dal\n\n1. Rinse 1 cup red lentils\n2. Simmer with turmeric and salt, 20 min\n3. Tadka: ghee, cumin, garlic, chili\n4. Pour over, finish with lemon",
    tags: ["recipe", "food"],
    labels: ["home"],
    category: "food",
  },
  {
    md: "# Wi-Fi at the cabin\n\nNetwork: `pinecone-5g`",
    tags: ["cabin"],
    labels: [],
    category: "travel",
  },
  {
    md: "# Gift ideas\n\n- Fountain pen\n- Board game (Wingspan?)\n- Plant",
    tags: ["gifts"],
    labels: ["personal", "ideas"],
    category: null,
  },
  {
    md: "# Workout\n\nMon: push\nWed: pull\nFri: legs\n\nStretch every day.",
    tags: ["fitness"],
    labels: ["personal"],
    category: "life",
  },
  {
    md: "Remember to renew the passport before March.",
    tags: ["travel", "documents"],
    labels: ["urgent", "personal"],
    category: "travel",
  },
  {
    md: "# Bug: drag handle\n\nThe drag handle shows at the top-left before the first hover. Repro: open a new knot, don't move the mouse.",
    tags: ["bug", "editor"],
    labels: ["work", "urgent"],
    category: "fmk",
  },
  {
    md: "# Packing list\n\n- Charger\n- Headphones\n- Rain jacket\n- Toothbrush\n- Snacks\n- Book",
    tags: ["travel"],
    labels: [],
    category: "travel",
  },
  {
    md: "# Quotes\n\n> The best way out is always through. (Robert Frost)",
    tags: ["quotes"],
    labels: [],
    category: "reading",
  },
  {
    md: "# Garden\n\nTomatoes need staking. Basil is bolting; pinch the flowers.",
    tags: ["garden", "plants"],
    labels: ["home"],
    category: "life",
  },
  {
    md: "# Code snippet\n\n```ts\nconst sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));\n```",
    tags: ["typescript", "snippet"],
    labels: ["work"],
    category: "projects",
  },
  {
    md: "# Movie night\n\n- Arrival\n- Paprika\n- The Grand Budapest Hotel",
    tags: ["movies"],
    labels: ["personal"],
    category: null,
  },
  {
    md: "Call the plumber about the kitchen sink.",
    tags: ["repairs"],
    labels: ["home", "urgent"],
    category: null,
  },
  {
    md: "# Ideas for the app\n\n- Search\n- Labels\n- Checklists\n- Offline mode",
    tags: ["roadmap"],
    labels: ["work", "ideas"],
    category: "fmk",
  },
  {
    md: "# Budget\n\n| Item | Amount |\n| --- | --- |\n| Rent | 1200 |\n| Food | 400 |",
    tags: ["money"],
    labels: ["home"],
    category: "life",
  },
  {
    md: "# Long note\n\nLorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.\n\nDuis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.",
    tags: [],
    labels: [],
    category: null,
  },
];

// --- Images for the typed knots (made with ImageMagick, kept in the temp folder) ---

const IMAGE_DIR = join(tmpdir(), "fmk-seed-images");

// Photos: already as the app keeps them (WebP, at most 2048 px). Plasma noise in two colors
const PHOTOS: Record<string, { size: string; colors: string; seed: number }> = {
  lake: { size: "1600x1067", colors: "steelblue-gold", seed: 3 },
  forest: { size: "1600x1067", colors: "darkgreen-khaki", seed: 4 },
  sunset: { size: "1200x1600", colors: "orange-purple", seed: 5 },
  desert: { size: "1600x900", colors: "tan-sienna", seed: 6 },
  night: { size: "1600x1067", colors: "navy-black", seed: 7 },
  meadow: { size: "1400x1400", colors: "yellowgreen-skyblue", seed: 8 },
  coast: { size: "1600x1067", colors: "teal-white", seed: 9 },
  berries: { size: "1200x1200", colors: "crimson-plum", seed: 10 },
};

// SVGs: kept as SVG by the app (already clean: no scripts)
const SVGS: Record<string, string> = {
  sunrise:
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#fde2b3"/>' +
    '<circle cx="300" cy="260" r="90" fill="#f4a261"/><path d="M0 300 Q150 220 300 300 T600 300 V400 H0Z" fill="#2a9d8f"/></svg>',
  map:
    '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><rect width="500" height="500" fill="#e9f5db"/>' +
    '<path d="M60 420 C160 300 220 360 300 220 S440 120 460 60" stroke="#e76f51" stroke-width="10" fill="none" stroke-dasharray="24 14"/>' +
    '<circle cx="60" cy="420" r="18" fill="#264653"/><circle cx="460" cy="60" r="18" fill="#e63946"/></svg>',
  knot:
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#264653"/>' +
    '<g fill="none" stroke="#e9c46a" stroke-width="22"><circle cx="160" cy="170" r="80"/><circle cx="240" cy="170" r="80"/>' +
    '<circle cx="200" cy="240" r="80"/></g></svg>',
  chart:
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#ffffff"/>' +
    '<g fill="#457b9d"><rect x="60" y="200" width="70" height="120"/><rect x="170" y="140" width="70" height="180"/>' +
    '<rect x="280" y="90" width="70" height="230"/><rect x="390" y="170" width="70" height="150"/></g>' +
    '<rect x="500" y="40" width="70" height="280" fill="#e63946"/></svg>',
};

type PoolImage = { file: string; w: number; h: number; thumb: string; tw: number; th: number };

const size = (file: string) =>
  execFileSync("magick", ["identify", "-format", "%w %h", file])
    .toString()
    .split(" ")
    .map(Number) as [number, number];

/**
 * Makes the images the typed knots use, once (kept in the temp folder): the photos as WebP,
 * the SVGs as files, and a cover thumbnail of each (WebP, at most 480 × 960 px), as the app
 * would make them.
 *
 * @returns {Record<string, PoolImage>} Each image's files and sizes, by name
 * @throws {Error} If ImageMagick (`magick`) isn't installed
 */
function imagePool(): Record<string, PoolImage> {
  mkdirSync(IMAGE_DIR, { recursive: true });
  const pool: Record<string, PoolImage> = {};
  const add = (name: string, file: string) => {
    const thumb = join(IMAGE_DIR, `${name}.thumb.webp`);
    if (!existsSync(thumb))
      execFileSync("magick", [file, "-resize", "480x960>", "-quality", "85", thumb]);
    const [w, h] = size(file);
    const [tw, th] = size(thumb);
    pool[name] = { file, w, h, thumb, tw, th };
  };
  for (const [name, p] of Object.entries(PHOTOS)) {
    const file = join(IMAGE_DIR, `${name}.webp`);
    if (!existsSync(file))
      execFileSync("magick", [
        "-seed",
        String(p.seed),
        "-size",
        p.size,
        `plasma:${p.colors}`,
        "-quality",
        "85",
        file,
      ]);
    add(name, file);
  }
  for (const [name, svg] of Object.entries(SVGS)) {
    const file = join(IMAGE_DIR, `${name}.svg`);
    writeFileSync(file, svg);
    add(name, file);
  }
  return pool;
}

/**
 * Uploads a blob as the app does: encrypted with its own key (secretstream), the key wrapped
 * with the master key. With a tag, an earlier upload of the same file is reused.
 *
 * @param {string} token The session
 * @param {Uint8Array} masterKey The user's master key
 * @param {Uint8Array} bytes The image's bytes
 * @param {boolean} dedup Look it up by its tag first (images; not thumbnails, like the app)
 * @returns {Promise<string>} The blob's id
 */
async function uploadBlob(token: string, masterKey: Uint8Array, bytes: Uint8Array, dedup: boolean) {
  const tag = dedup ? dedupTag(bytes, masterKey) : undefined;
  if (tag) {
    const found = await request<{ id: string }>(
      "GET",
      `/blob?tag=${encodeURIComponent(tag)}`,
      undefined,
      token,
    ).catch((e) => ((e as { status?: number }).status === 404 ? null : Promise.reject(e)));
    if (found) return found.id;
  }
  const id = crypto.randomUUID();
  const { key, data } = encryptBlob(bytes);
  const wrapped = wrapBlobKey(key, masterKey);
  const res = await fetch(`${BASE_URL}/blob/${id}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/octet-stream",
      "X-Blob-Key": wrapped.data,
      "X-Blob-Key-Iv": wrapped.iv,
      "X-Blob-Sha256": blobSha256(data),
      ...(tag && { "X-Blob-Tag": tag }),
    },
    body: data,
  });
  if (!res.ok) throw new Error(`PUT /blob/${id}: HTTP ${res.status} ${await res.text()}`);
  return id;
}

// --- Encoding / crypto (mirrors src/lib/FMK/crypto.ts) ---

const b64 = (b: Uint8Array) => sodium.to_base64(b, sodium.base64_variants.ORIGINAL);
const unb64 = (s: string) => sodium.from_base64(s, sodium.base64_variants.ORIGINAL);
const NONCE = () => sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);

const aead = (plain: string | Uint8Array, key: Uint8Array, ad: string | null) => {
  const iv = NONCE();
  return {
    data: b64(sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, iv, key)),
    iv: b64(iv),
  };
};
const unaead = (data: string, iv: string, key: Uint8Array, ad: string | null) =>
  sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, unb64(data), ad, unb64(iv), key);

const encrKey = (secret: Uint8Array) =>
  sodium.crypto_kdf_derive_from_key(32, 1, "fmk_encr", secret);
const authHash = (secret: Uint8Array) =>
  sodium.crypto_hash_sha256(sodium.crypto_kdf_derive_from_key(32, 2, "fmk_auth", secret));

const lines = (md: string) => md.split("\n").filter((l) => l.trim());
const titleOf = (md: string) => (lines(md)[0] ?? "").replace(/^#+\s*/, "").slice(0, 200);
const previewOf = (md: string) =>
  lines(md)
    .slice(1)
    .join("\n")
    .replace(/^#+\s*/, "")
    .slice(0, 300);

// --- API ---

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok)
    throw Object.assign(new Error(`${method} ${path}: HTTP ${res.status} ${text}`), {
      status: res.status,
    });
  return (text ? JSON.parse(text) : undefined) as T;
}

async function register(name: string, username: string) {
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const secret = sodium.crypto_pwhash(
    32,
    PASSWORD,
    salt,
    sodium.crypto_pwhash_OPSLIMIT_MODERATE,
    sodium.crypto_pwhash_MEMLIMIT_MODERATE,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
  const kek = encrKey(secret);
  const keys = sodium.crypto_box_keypair();
  const master = aead(sodium.randombytes_buf(32), kek, null);
  const priv = aead(keys.privateKey, kek, null);
  await request("POST", "/register", {
    name,
    username,
    authHash: b64(authHash(secret)),
    kdf_salt: b64(salt),
    encrypted_master_key: master.data,
    encrypted_master_key_iv: master.iv,
    pub_key_x25519: b64(keys.publicKey),
    encrypted_priv_key: priv.data,
    encrypted_priv_key_iv: priv.iv,
  });
}

type Prelogin = { kdf_salt: string; kdf_iterations: number; kdf_mem_kib: number; kdf_algo: number };
type Login = {
  encrypted_master_key: string;
  encrypted_master_key_iv: string;
  encrypted_priv_key: string;
  encrypted_priv_key_iv: string;
  pub_key_x25519: string;
  sealed_session_id: string;
};

async function login(username: string, pre: Prelogin) {
  const secret = sodium.crypto_pwhash(
    32,
    PASSWORD,
    unb64(pre.kdf_salt),
    pre.kdf_iterations,
    pre.kdf_mem_kib,
    pre.kdf_algo,
  );
  const res = await request<Login>("POST", "/login", { username, authHash: b64(authHash(secret)) });
  const kek = encrKey(secret);
  const masterKey = unaead(res.encrypted_master_key, res.encrypted_master_key_iv, kek, null);
  const privKey = unaead(res.encrypted_priv_key, res.encrypted_priv_key_iv, kek, null);
  const sessionId = sodium.crypto_box_seal_open(
    unb64(res.sealed_session_id),
    unb64(res.pub_key_x25519),
    privKey,
  );
  // Same variant the app uses (stores/session.ts): the server hashed URL-safe, unpadded base64
  return {
    token: sodium.to_base64(sessionId, sodium.base64_variants.URLSAFE_NO_PADDING),
    masterKey,
  };
}

// --- Seeding ---

// Deterministic, so reseeding gives the same pins and colors
function rng(seed: number) {
  return () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
}

type Ids = { labels: Record<string, string>; categories: Record<string, string> };

// Saves the labels and categories in user_attributes (replacing what is there), and returns
// their ids by key
async function seedUserAttributes(token: string, masterKey: Uint8Array): Promise<Ids> {
  const ids: Ids = { labels: {}, categories: {} };
  for (const key of Object.keys(LABELS)) ids.labels[key] = crypto.randomUUID();
  for (const key of Object.keys(CATEGORIES)) ids.categories[key] = crypto.randomUUID();

  const labels = Object.fromEntries(
    Object.entries(LABELS).map(([key, label]) => [ids.labels[key], label]),
  );
  const categories = Object.fromEntries(
    Object.entries(CATEGORIES).map(([key, { name, parent, order }]) => [
      ids.categories[key],
      { name, parentId: parent && ids.categories[parent]!, order },
    ]),
  );
  const sealed = aead(
    JSON.stringify({ knots: { labels, categories } }),
    masterKey,
    "user_attributes",
  );
  const body = { data: sealed.data, data_iv: sealed.iv };

  // PUT needs the revision of the row it replaces; with no row yet, POST
  const current = await request<{ revision: number }>("GET", "/user/attr", undefined, token).catch(
    (e) => {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    },
  );
  if (current) await request("PUT", "/user/attr", { ...body, revision: current.revision }, token);
  else await request("POST", "/user/attr", body, token);
  return ids;
}

async function seedKnots(
  token: string,
  masterKey: Uint8Array,
  { count, pinned, colors }: Seed,
  username: string,
) {
  const random = rng([...username].reduce((a, c) => a + c.charCodeAt(0), 0));
  const ids = await seedUserAttributes(token, masterKey);
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    const note = NOTES[i % NOTES.length]!;
    // More knots than notes: later copies get a number on their title line ("# Groceries (2)")
    const copy = Math.floor(i / NOTES.length);
    const md = copy ? note.md.replace(/^.*/, (line) => `${line} (${copy + 1})`) : note.md;
    const knotKey = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
    const content = aead(md, knotKey, "content");
    const title = aead(titleOf(md), knotKey, "title");
    const wrapped = aead(knotKey, masterKey, "knot_key");
    const knot = await request<{ id: string }>(
      "POST",
      "/knot",
      {
        encrypted_content: content.data,
        encrypted_content_iv: content.iv,
        encrypted_title: title.data,
        encrypted_title_iv: title.iv,
        wrapped_knot_key: wrapped.data,
        wrapped_knot_key_iv: wrapped.iv,
      },
      token,
    );
    // Pin every few knots, spread through the list; ~1 in 4 colored knots keeps the default
    const pin =
      pinned > 0 && i % Math.floor(count / pinned) === 0 && i / Math.floor(count / pinned) < pinned;
    const color = colors && random() > 0.25 ? COLORS[Math.floor(random() * COLORS.length)]! : null;
    const attrs = JSON.stringify({
      color,
      pinned: pin,
      order: now - i, // first note on top, in both sections
      title: titleOf(md),
      preview: previewOf(md),
      tags: note.tags,
      labels: note.labels.map((key) => ids.labels[key]!),
      category: note.category && ids.categories[note.category]!,
      archived: false,
      sortChecked: false,
      groupChecked: false,
      cover: null,
    });
    const sealed = aead(attrs, masterKey, "knot_attributes");
    await request(
      "POST",
      `/knot/${knot.id}/attr`,
      { data: sealed.data, data_iv: sealed.iv },
      token,
    );
  }
}

// --- Typed knots (test6, test7): images, SVGs, several images, checklists, rich text ---

type TypedNote = {
  // The Markdown; `img(name)` gives an image's link (uploaded first)
  md: (img: (name: string) => string) => string;
  tags: string[];
  labels: (keyof typeof LABELS)[];
  category: string | null;
  color?: string; // fixed color (others get random ones)
  sortChecked?: boolean;
  groupChecked?: boolean;
  archived?: boolean;
};

const TYPED_NOTES: TypedNote[] = [
  // Image knots: a photo and a caption (the card shows the cover and the caption)
  {
    md: (i) =>
      `# Lake morning\n\n${i("lake")}\n\nMist over the water before seven. Nobody else around.`,
    tags: ["photo", "outdoors"],
    labels: ["personal"],
    category: "photos",
  },
  {
    md: (i) =>
      `${i("forest")}\n\nForest trail behind the cabin. Good for a short walk after lunch.`,
    tags: ["photo", "walks"],
    labels: ["personal"],
    category: "travel",
  },
  {
    md: (i) =>
      `# Sunset from the roof\n\n${i("sunset")}\n\nOrange first, then purple for about ten minutes.`,
    tags: ["photo"],
    labels: ["ideas"],
    category: "photos",
    color: "warning",
  },
  {
    md: (i) => `# Berries\n\n${i("berries")}\n\nFor the jam: about two kilos.`,
    tags: ["photo", "food"],
    labels: ["home"],
    category: "food",
  },
  // SVG knots
  {
    md: (i) => `# Sunrise sketch\n\n${i("sunrise")}\n\nA quick vector drawing for the blog header.`,
    tags: ["svg", "drawing"],
    labels: ["ideas"],
    category: "sketches",
  },
  {
    md: (i) =>
      `# Route to the lookout\n\n${i("map")}\n\nStart at the blue dot, the red one is the top.`,
    tags: ["svg", "map"],
    labels: ["personal"],
    category: "travel",
    color: "info",
  },
  {
    md: (i) => `# Logo idea\n\n${i("knot")}\n\nThree loops, tied. Too busy?`,
    tags: ["svg", "design"],
    labels: ["work", "ideas"],
    category: "fmk",
  },
  // Several images (the first one is the cover)
  {
    md: (i) =>
      `# Road trip\n\n${i("desert")}\n\n${i("coast")}\n\n${i("night")}\n\nThree stops on the way north.`,
    tags: ["photo", "trip"],
    labels: ["personal"],
    category: "travel",
  },
  {
    md: (i) =>
      `# Garden, before and after\n\n${i("meadow")}\n\n${i("forest")}\n\nSpring, then July.`,
    tags: ["photo", "garden"],
    labels: ["home"],
    category: "life",
  },
  {
    md: (i) => `# Q3 numbers\n\n${i("chart")}\n\n${i("lake")}\n\nThe chart, and the offsite venue.`,
    tags: ["work", "svg"],
    labels: ["work"],
    category: "projects",
  },
  // Checklists: both toggles (ticked items moved down and grouped)
  {
    md: () => `- [ ] Bread\n- [ ] Coffee beans\n- [ ] Spinach\n- [x] Milk\n- [x] Eggs`,
    tags: ["shopping"],
    labels: ["home"],
    category: "lists",
    sortChecked: true,
    groupChecked: true,
  },
  {
    md: () =>
      `# Packing\n\n- [ ] Charger\n- [ ] Rain jacket\n  - [ ] The light one\n- [ ] Book\n- [x] Passport\n- [x] Tickets`,
    tags: ["travel", "packing"],
    labels: ["personal", "urgent"],
    category: "lists",
    sortChecked: true,
    groupChecked: true,
    color: "accent",
  },
  // Checklists: ticked items moved down, not grouped
  {
    md: () =>
      `# Release checklist\n\n- [ ] Changelog\n- [ ] Tag the build\n- [x] Tests pass\n- [x] Review`,
    tags: ["work"],
    labels: ["work"],
    category: "fmk",
    sortChecked: true,
  },
  // Checklists: toggles off (ticked items stay where they are)
  {
    md: () => `# Weekend\n\n- [x] Laundry\n- [ ] Call mom\n- [x] Groceries\n- [ ] Fix the bike`,
    tags: ["weekend"],
    labels: ["personal"],
    category: "life",
  },
  // An image knot with a checklist
  {
    md: (i) => `# Jam day\n\n${i("berries")}\n\n- [ ] Jars\n- [ ] Sugar\n- [x] Berries`,
    tags: ["food", "photo"],
    labels: ["home"],
    category: "food",
    sortChecked: true,
    groupChecked: true,
  },
  // Rich text: a table, math, code and a collapsible section
  {
    md: () =>
      `# Knots and uses\n\n| Knot | Use |\n| --- | --- |\n| Bowline | A fixed loop |\n| Clove | Around a post |\n\nInline math: $E = mc^2$\n\n:::details\n\n:::detailsSummary\n\nMore\n\n:::\n\n:::detailsContent\n\nA sheet bend joins two ropes.\n\n:::\n\n:::`,
    tags: ["reference"],
    labels: ["ideas"],
    category: "reading",
  },
  // Archived: an image knot and a checklist (they keep their category)
  {
    md: (i) => `# Old flat\n\n${i("night")}\n\nThe view from the old kitchen window.`,
    tags: ["photo"],
    labels: ["personal"],
    category: "photos",
    archived: true,
  },
  {
    md: () => `- [x] Boxes\n- [x] Movers\n- [x] Keys back`,
    tags: ["moving"],
    labels: ["home"],
    category: "lists",
    sortChecked: true,
    groupChecked: true,
    archived: true,
  },
];

// --- Embed knots (test8): YouTube embeds, alone and with other content ---

// `:::youtube {src="..."} :::` is the rich editor's Markdown for an embed (@tiptap/extension-youtube).
// Blender's open movies: free to share, and unlikely to be taken down
const yt = (id: string, start?: number) =>
  `:::youtube {src="https://www.youtube.com/watch?v=${id}"${start ? ` start="${start}"` : ""}} :::`;
const BUNNY = "aqz-KE-bpKQ";
const SINTEL = "eRsGyueVLvQ";
const STEEL = "R6MlUcmOul8";
const LAUNDROMAT = "Y-rmzh0PI3c";

const EMBED_NOTES: TypedNote[] = [
  {
    md: () =>
      `# Big Buck Bunny\n\n${yt(BUNNY)}\n\nThe short with the rabbit. Good for testing a plain embed.`,
    tags: ["video"],
    labels: ["ideas"],
    category: "reading",
  },
  {
    md: () => `# Sintel, from the fight\n\n${yt(SINTEL, 300)}\n\nStarts five minutes in.`,
    tags: ["video"],
    labels: ["personal"],
    category: "reading",
    color: "info",
  },
  {
    md: () => `# Open movies\n\n${yt(STEEL)}\n\n${yt(LAUNDROMAT)}\n\nTwo in one knot.`,
    tags: ["video", "list"],
    labels: ["ideas"],
    category: "reading",
  },
  {
    md: (i) =>
      `# Lake, then a film\n\n${i("lake")}\n\n${yt(BUNNY)}\n\nThe photo is the cover; the embed comes after.`,
    tags: ["video", "photo"],
    labels: ["personal"],
    category: "photos",
  },
  {
    md: () => `# Movie night\n\n${yt(SINTEL)}\n\n- [ ] Popcorn\n- [ ] Blanket\n- [x] Pick the film`,
    tags: ["video", "weekend"],
    labels: ["home"],
    category: "lists",
    sortChecked: true,
    groupChecked: true,
  },
  {
    md: () =>
      `# Runtimes\n\n| Film | Minutes |\n| --- | --- |\n| Big Buck Bunny | 10 |\n| Tears of Steel | 12 |\n\n${yt(STEEL)}`,
    tags: ["video", "reference"],
    labels: ["work"],
    category: "reading",
  },
  {
    md: () =>
      `# Folded away\n\n:::details\n\n:::detailsSummary\n\nWatch\n\n:::\n\n:::detailsContent\n\n${yt(LAUNDROMAT)}\n\n:::\n\n:::`,
    tags: ["video"],
    labels: ["ideas"],
    category: "reading",
  },
  {
    md: () => `${yt(BUNNY)}\n\nNo title line: the card shows this caption.`,
    tags: ["video"],
    labels: [],
    category: null,
  },
  {
    md: () =>
      `# Tears of Steel, the ending\n\n${yt(STEEL, 600)}\n\nMath for the frame rate: $24 \\times 60 = 1440$ frames a minute.`,
    tags: ["video", "math"],
    labels: ["work"],
    category: "projects",
    color: "accent",
  },
  {
    md: () => `# Watched\n\n${yt(LAUNDROMAT)}\n\nSeen it; kept for later.`,
    tags: ["video"],
    labels: ["personal"],
    category: "reading",
    archived: true,
  },
];

/**
 * Seeds knots of every type for the newer test users: image knots with covers, SVGs,
 * several images, checklists with their toggles, rich text, archived knots. With
 * `notes`, other knots of the same kind (the YouTube embeds of EMBED_NOTES).
 *
 * 1. Make the images (`imagePool`) and save the labels and categories.
 * 2. For each knot (TYPED_NOTES in a loop; later rounds get a number on their title):
 *    upload its images (each once per user, found again by its tag), and its cover's
 *    thumbnail (the first image's).
 * 3. Create the knot, listing its images and cover (`blob_ids`), then its attributes
 *    (with the cover, the checklist toggles, archived), titled and previewed as the app does.
 *
 * @param {string} token The session
 * @param {Uint8Array} masterKey The user's master key
 * @param {Seed} seed How many, pinned, colors
 * @param {string} username For the random colors (same on every run)
 * @param {TypedNote[]} [notes] The knots to make, in a loop (default: TYPED_NOTES)
 * @returns {Promise<void>} Resolves once all are seeded
 */
async function seedTypedKnots(
  token: string,
  masterKey: Uint8Array,
  { count, pinned, colors }: Seed,
  username: string,
  notes: TypedNote[] = TYPED_NOTES,
) {
  const random = rng([...username].reduce((a, c) => a + c.charCodeAt(0), 0));
  const ids = await seedUserAttributes(token, masterKey);
  const pool = imagePool();
  const images = new Map<string, string>(); // name → blob id
  const thumbs = new Map<string, string>(); // name → thumbnail blob id
  const imageId = async (name: string) => {
    if (!images.has(name))
      images.set(name, await uploadBlob(token, masterKey, readFileSync(pool[name]!.file), true));
    return images.get(name)!;
  };
  const thumbId = async (name: string) => {
    if (!thumbs.has(name))
      thumbs.set(name, await uploadBlob(token, masterKey, readFileSync(pool[name]!.thumb), false));
    return thumbs.get(name)!;
  };

  const now = Date.now();
  for (let i = 0; i < count; i++) {
    const note = notes[i % notes.length]!;
    const used: string[] = [];
    const placeholder = (name: string) => (used.push(name), `@@${name}@@`);
    let md = note.md(placeholder);
    for (const name of used) {
      const p = pool[name]!;
      md = md.replace(
        `@@${name}@@`,
        `![${name}](fmk:img/${await imageId(name)}?w=${p.w}&h=${p.h})`,
      );
    }
    const copy = Math.floor(i / notes.length);
    if (copy) md = md.replace(/^(#.*|- \[[ x]\] .*)$/m, (line) => `${line} (${copy + 1})`);

    const first = used[0];
    const cover = first
      ? {
          id: await thumbId(first),
          source: await imageId(first),
          w: pool[first]!.tw,
          h: pool[first]!.th,
        }
      : null;
    const blobIds = [
      ...new Set([...(await Promise.all(used.map(imageId))), ...(cover ? [cover.id] : [])]),
    ];

    const knotKey = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
    const content = seal(md, knotKey, "content");
    const title = seal(appTitleOf(md), knotKey, "title");
    const wrapped = seal(knotKey, masterKey, "knot_key");
    const knot = await request<{ id: string }>(
      "POST",
      "/knot",
      {
        encrypted_content: content.data,
        encrypted_content_iv: content.iv,
        encrypted_title: title.data,
        encrypted_title_iv: title.iv,
        wrapped_knot_key: wrapped.data,
        wrapped_knot_key_iv: wrapped.iv,
        blob_ids: blobIds,
      },
      token,
    );
    const pin =
      !note.archived &&
      pinned > 0 &&
      i % Math.floor(count / pinned) === 0 &&
      i / Math.floor(count / pinned) < pinned;
    const color =
      note.color ??
      (colors && random() > 0.3 ? COLORS[Math.floor(random() * COLORS.length)]! : null);
    const attrs = JSON.stringify({
      color,
      pinned: pin,
      order: now - i,
      tags: note.tags,
      labels: note.labels.map((key) => ids.labels[key]!),
      category: note.category && ids.categories[note.category]!,
      archived: !!note.archived,
      sortChecked: !!note.sortChecked,
      groupChecked: !!note.sortChecked && !!note.groupChecked,
      title: appTitleOf(md),
      preview: appPreviewOf(md),
      cover,
    });
    const sealed = seal(attrs, masterKey, "knot_attributes");
    await request(
      "POST",
      `/knot/${knot.id}/attr`,
      { data: sealed.data, data_iv: sealed.iv },
      token,
    );
  }
}

async function setUp({ name, username, seed }: (typeof USERS)[number]) {
  let pre: Prelogin;
  try {
    pre = await request<Prelogin>("POST", "/prelogin", { username });
  } catch (e) {
    if ((e as { status?: number }).status !== 404) throw e;
    await register(name, username);
    console.log(`${username}: registered`);
    pre = await request<Prelogin>("POST", "/prelogin", { username });
  }

  const { token, masterKey } = await login(username, pre);
  let rows = await request<{ knot_id: string }[]>("GET", "/knot/attr", undefined, token);

  if (RESET && rows.length) {
    for (const r of rows) await request("DELETE", `/knot/${r.knot_id}`, undefined, token);
    console.log(`${username}: deleted ${rows.length} knot(s)`);
    rows = [];
  }
  if (rows.length) return console.log(`${username}: already has ${rows.length} knot(s), skipped`);
  if (!seed.count) return console.log(`${username}: ready (no knots)`);

  if (seed.embeds) await seedTypedKnots(token, masterKey, seed, username, EMBED_NOTES);
  else if (seed.types) await seedTypedKnots(token, masterKey, seed, username);
  else await seedKnots(token, masterKey, seed, username);
  console.log(`${username}: seeded ${seed.count} knot(s)`);
}

await sodium.ready;
if (!process.env.VITE_API_BASE_URL) throw new Error("VITE_API_BASE_URL is not set (see .env)");
console.log(`API: ${BASE_URL}`);
for (const user of USERS) await setUp(user);
