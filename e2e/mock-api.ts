import type { BrowserContext, Route } from "@playwright/test";
import sodium from "libsodium-wrappers-sumo";

export const TEST_USER = { username: "tester", password: "testpass1" };

type Json = Record<string, unknown>;
export type ApiCall = { method: string; path: string; body: Json | null; auth: string | null };

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
};
const b64 = (b: Uint8Array) => sodium.to_base64(b, sodium.base64_variants.ORIGINAL);

// Server responses for TEST_USER, built with the same scheme as FMK's register/login
function makeLoginResponses() {
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const ops = sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE; // fast KDF settings for tests
  const mem = sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE;
  const algo = sodium.crypto_pwhash_ALG_ARGON2ID13;
  const masterSecret = sodium.crypto_pwhash(32, TEST_USER.password, salt, ops, mem, algo);
  const kek = sodium.crypto_kdf_derive_from_key(32, 1, "fmk_encr", masterSecret);
  const wrap = (m: Uint8Array) => {
    const iv = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    return [b64(sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(m, null, null, iv, kek)), b64(iv)];
  };
  const keys = sodium.crypto_box_keypair();
  const [encrypted_master_key, encrypted_master_key_iv] = wrap(sodium.randombytes_buf(32));
  const [encrypted_priv_key, encrypted_priv_key_iv] = wrap(keys.privateKey);
  return {
    prelogin: { kdf_salt: b64(salt), kdf_iterations: ops, kdf_mem_kib: mem, kdf_algo: algo },
    login: {
      encrypted_master_key,
      encrypted_master_key_iv,
      encrypted_priv_key,
      encrypted_priv_key_iv,
      pub_key_x25519: b64(keys.publicKey),
      sealed_session_id: b64(sodium.crypto_box_seal(sodium.randombytes_buf(32), keys.publicKey)),
    },
  };
}

// In-memory stand-in for the Go API, installed per browser context
export class MockApi {
  knots = new Map<string, Json>();
  attrs = new Map<string, Json>();
  calls: ApiCall[] = [];
  indexDelayMs = 0; // simulate a slow GET /knot/attr: answered with the data as of the request
  writeDelayMs = 0; // simulate slow writes (POST/PUT/DELETE): stored and answered after the delay
  private nextId = 1;
  private auth!: ReturnType<typeof makeLoginResponses>;

  async install(context: BrowserContext) {
    await sodium.ready;
    this.auth = makeLoginResponses();
    await context.route("**/api/v1/**", (route) => this.handle(route));
  }

  // Calls matching "METHOD /path" (path may be a RegExp)
  find(method: string, path: string | RegExp) {
    return this.calls.filter(
      (c) => c.method === method && (typeof path === "string" ? c.path === path : path.test(c.path)),
    );
  }
  summary() {
    return this.calls.map((c) => `${c.method} ${c.path}`);
  }
  reset() {
    this.calls = [];
  }

  private async handle(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, "");
    const body = (req.postDataJSON() as Json | null) ?? null;
    this.calls.push({ method: req.method(), path, body, auth: req.headers()["authorization"] ?? null });
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data, headers: CORS });
    const now = new Date().toISOString();
    const key = `${req.method()} ${path}`;
    if (req.method() !== "GET" && this.writeDelayMs) await new Promise((r) => setTimeout(r, this.writeDelayMs));

    if (key === "POST /prelogin") return json(this.auth.prelogin);
    if (key === "POST /login") return json(this.auth.login);
    if (key === "POST /register") return json({}, 201);
    if (key === "POST /knot") {
      const id = `k${this.nextId++}`;
      this.knots.set(id, { ...body, id, key_version: 1 });
      return json(this.knots.get(id), 201);
    }
    if (key === "GET /knot/attr") {
      const rows = [...this.attrs].map(([id, a]) => ({ ...a, knot_id: id }));
      if (this.indexDelayMs) await new Promise((r) => setTimeout(r, this.indexDelayMs));
      return json(rows);
    }

    const attr = path.match(/^\/knot\/([^/]+)\/attr$/);
    if (attr) {
      const id = attr[1]!;
      if (req.method() === "GET") return this.attrs.has(id) ? json({ ...this.attrs.get(id), knot_id: id }) : json({}, 404);
      this.attrs.set(id, { ...body, owner_id: "u1", key_version: 1, updated_at: now });
      return json({ ...this.attrs.get(id), knot_id: id }, req.method() === "POST" ? 201 : 200);
    }

    const knot = path.match(/^\/knot\/([^/]+)$/);
    if (knot) {
      const id = knot[1]!;
      if (!this.knots.has(id)) return json({}, 404);
      if (req.method() === "GET") return json(this.knots.get(id));
      if (req.method() === "DELETE") {
        this.knots.delete(id);
        this.attrs.delete(id);
        return route.fulfill({ status: 204, headers: CORS });
      }
      this.knots.set(id, { ...this.knots.get(id), ...body, id });
      return json(this.knots.get(id));
    }

    return json({ message: "not mocked" }, 404);
  }
}
