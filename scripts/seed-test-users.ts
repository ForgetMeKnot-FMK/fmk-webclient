// Creates and seeds the manual-testing accounts (test0..test4) against the real API.
// Idempotent: existing users are logged into, and only seeded when they have no knots.
// Seeded knots get tags, labels and a category. The labels and categories themselves are
// saved in the user's user_attributes.
//
//   bun run seed:test-users            # create + seed whatever is missing
//   bun run seed:test-users --reset    # delete the test users' knots, then reseed
//
// Uses the same crypto scheme as src/lib/FMK (register, login, knot/attribute sealing);
// kept standalone because the app's modules depend on Pinia stores.
import sodium from "libsodium-wrappers-sumo";

const PASSWORD = "test1234";
const BASE_URL = `${process.env.VITE_API_BASE_URL}/api/v1`;
const RESET = process.argv.includes("--reset");

type Seed = { count: number; pinned: number; colors: boolean };
const USERS: { name: string; username: string; seed: Seed }[] = [
  { name: "Test Zero", username: "test0", seed: { count: 0, pinned: 0, colors: false } },
  { name: "Test One", username: "test1", seed: { count: 3, pinned: 0, colors: false } },
  { name: "Test Two", username: "test2", seed: { count: 18, pinned: 0, colors: false } },
  { name: "Test Three", username: "test3", seed: { count: 18, pinned: 4, colors: false } },
  { name: "Test Four", username: "test4", seed: { count: 18, pinned: 4, colors: true } },
  { name: "Test Five", username: "test5", seed: { count: 200, pinned: 12, colors: true } },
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
};
type Note = { md: string; tags: string[]; labels: (keyof typeof LABELS)[]; category: string | null };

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
    md: "# Quotes\n\n> The best way out is always through. — Robert Frost",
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
    md: "# Ideas for the app\n\n- Search\n- Labels\n- Checklists\n- Offline mode\n- Sharing via public keys",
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

// --- Encoding / crypto (mirrors src/lib/FMK/crypto.ts) ---

const b64 = (b: Uint8Array) => sodium.to_base64(b, sodium.base64_variants.ORIGINAL);
const unb64 = (s: string) => sodium.from_base64(s, sodium.base64_variants.ORIGINAL);
const NONCE = () => sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);

const aead = (plain: string | Uint8Array, key: Uint8Array, ad: string | null) => {
  const iv = NONCE();
  return { data: b64(sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, iv, key)), iv: b64(iv) };
};
const unaead = (data: string, iv: string, key: Uint8Array, ad: string | null) =>
  sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, unb64(data), ad, unb64(iv), key);

const encrKey = (secret: Uint8Array) => sodium.crypto_kdf_derive_from_key(32, 1, "fmk_encr", secret);
const authHash = (secret: Uint8Array) =>
  sodium.crypto_hash_sha256(sodium.crypto_kdf_derive_from_key(32, 2, "fmk_auth", secret));

const lines = (md: string) => md.split("\n").filter((l) => l.trim());
const titleOf = (md: string) => (lines(md)[0] ?? "").replace(/^#+\s*/, "").slice(0, 200);
const previewOf = (md: string) => lines(md).slice(1).join("\n").replace(/^#+\s*/, "").slice(0, 300);

// --- API ---

async function request<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`${method} ${path}: HTTP ${res.status} ${text}`), { status: res.status });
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
  const secret = sodium.crypto_pwhash(32, PASSWORD, unb64(pre.kdf_salt), pre.kdf_iterations, pre.kdf_mem_kib, pre.kdf_algo);
  const res = await request<Login>("POST", "/login", { username, authHash: b64(authHash(secret)) });
  const kek = encrKey(secret);
  const masterKey = unaead(res.encrypted_master_key, res.encrypted_master_key_iv, kek, null);
  const privKey = unaead(res.encrypted_priv_key, res.encrypted_priv_key_iv, kek, null);
  const sessionId = sodium.crypto_box_seal_open(unb64(res.sealed_session_id), unb64(res.pub_key_x25519), privKey);
  // Same variant the app uses (stores/session.ts): the server hashed URL-safe, unpadded base64
  return { token: sodium.to_base64(sessionId, sodium.base64_variants.URLSAFE_NO_PADDING), masterKey };
}

// --- Seeding ---

// Deterministic, so reseeding gives the same pins and colors
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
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
  const sealed = aead(JSON.stringify({ knots: { labels, categories } }), masterKey, "user_attributes");
  const body = { data: sealed.data, data_iv: sealed.iv };

  // PUT needs the revision of the row it replaces; with no row yet, POST
  const current = await request<{ revision: number }>("GET", "/user/attr", undefined, token).catch((e) => {
    if ((e as { status?: number }).status === 404) return null;
    throw e;
  });
  if (current) await request("PUT", "/user/attr", { ...body, revision: current.revision }, token);
  else await request("POST", "/user/attr", body, token);
  return ids;
}

async function seedKnots(token: string, masterKey: Uint8Array, { count, pinned, colors }: Seed, username: string) {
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
    const pin = pinned > 0 && i % Math.floor(count / pinned) === 0 && i / Math.floor(count / pinned) < pinned;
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
    });
    const sealed = aead(attrs, masterKey, "knot_attributes");
    await request("POST", `/knot/${knot.id}/attr`, { data: sealed.data, data_iv: sealed.iv }, token);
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

  await seedKnots(token, masterKey, seed, username);
  console.log(`${username}: seeded ${seed.count} knot(s)`);
}

await sodium.ready;
if (!process.env.VITE_API_BASE_URL) throw new Error("VITE_API_BASE_URL is not set (see .env)");
console.log(`API: ${BASE_URL}`);
for (const user of USERS) await setUp(user);
