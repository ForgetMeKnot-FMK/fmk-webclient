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

/**
 * Server responses for TEST_USER, made the same way as FMK's register and login.
 *
 * `moderate` uses the KDF settings of real accounts (slow, 256 MiB). Tests use the fast ones.
 */
function makeLoginResponses(moderate = false) {
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const ops = moderate ? sodium.crypto_pwhash_OPSLIMIT_MODERATE : sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE;
  const mem = moderate ? sodium.crypto_pwhash_MEMLIMIT_MODERATE : sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE;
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
  const authKey = sodium.crypto_kdf_derive_from_key(32, 2, "fmk_auth", masterSecret);
  return {
    /* What the right password gives */
    authHash: b64(sodium.crypto_hash_sha256(authKey)),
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

/* Like the server, writes answer with only what the client doesn't have */
const knotWritten = (k: Json) => ({ id: k.id, revision: k.revision, created_at: k.created_at, updated_at: k.updated_at });

/**
 * In-memory stand-in for the Go API, installed per browser context.
 *
 * Like the server, every write adds 1 to `revision`, and stamps it on the rows it changes.
 */
export class MockApi {
  knots = new Map<string, Json>();
  attrs = new Map<string, Json>();

  /* Knot id → the revision that deleted it */
  deleted = new Map<string, number>();

  /* Deleted knots, for GET /knot/trash */
  trash = new Map<string, { knot: Json; attr?: Json }>();
  userAttrs: Json | null = null;
  revision = 0;
  calls: ApiCall[] = [];

  /* Slow GET /sync (or /knot/attr), answered with the data from the time of the request */
  indexDelayMs = 0;

  /* POST /register answers 500 (like a taken username) */
  registerFails = false;

  /* Every request fails as if the network were down (not recorded) */
  offline = false;

  /* GET /sessions: the current one (every request counts as it) and another device */
  sessions: Json[] = [
    { id: "s-here", device_label: "Desktop", browser: "Chrome", os: "Linux", ip: "10.0.0.2", current: true },
    { id: "s-phone", device_label: "Mobile", browser: "Firefox", os: "Android", ip: "10.0.0.3", current: false },
  ].map((x) => ({ ...x, user_agent: "", created_at: "2026-10-01T10:00:00Z", last_used_at: new Date().toISOString(), expires_at: "2026-11-01T10:00:00Z" }));

  /* POST /logout was called */
  loggedOut = false;

  /* Knot and attribute writes answer 400 (refused, so they don't wait in the outbox) */
  writesFail = false;

  /* Bearer headers answered with 401, like an expired or replaced session */
  rejected = new Set<string>();

  /* Slow writes (POST/PUT/DELETE): stored, and answered after the delay */
  writeDelayMs = 0;

  /* Blobs (images), as the server keeps them: encrypted bytes and their wrapped key */
  blobs = new Map<string, { data: Buffer; wrapped_key: string; wrapped_key_iv: string; sha256: string; tag: string | null }>();

  /* Knot id → the blob ids its last write listed */
  knotBlobs = new Map<string, string[]>();

  /* Per knot (100 images and a cover) */
  quota = { knot_count: 101, knot_bytes: 25 * 1024 * 1024 };
  private nextId = 1;
  private auth!: ReturnType<typeof makeLoginResponses>;

  async install(context: BrowserContext) {
    await sodium.ready;
    this.auth = makeLoginResponses();
    await context.route("**/api/v1/**", (route) => this.handle(route));
  }

  /**
   * The client's master key, for seal() and open().
   * Tests share one login, so it is read from the page: `api.masterKey = await clientMasterKey(page)`
   */
  masterKey: Uint8Array | null = null;

  /* Encrypt / decrypt JSON with the master key, as the client does (`ad` names the field) */
  seal(value: unknown, ad: string) {
    const key = this.masterKey!;
    const iv = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const plain = JSON.stringify(value);
    return { data: b64(sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, iv, key)), data_iv: b64(iv) };
  }
  open(row: Json, ad: string): unknown {
    const dec = (s: unknown) => sodium.from_base64(s as string, sodium.base64_variants.ORIGINAL);
    const plain = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, dec(row.data), ad, dec(row.data_iv), this.masterKey!);
    return JSON.parse(sodium.to_string(plain));
  }

  /* Like the server: a knot write that adds blobs beyond the per-knot quota is refused */
  overQuota(knotId: string, ids: unknown) {
    if (!Array.isArray(ids)) return false;
    const before = this.knotBlobs.get(knotId) ?? [];
    if (ids.every((id) => before.includes(id))) return false;
    const size = ids.reduce((n, id) => n + (this.blobs.get(id)?.data.length ?? 0), 0);
    return ids.length > this.quota.knot_count || size > this.quota.knot_bytes;
  }

  /* A blob's details, as GET /blob/:id/key answers */
  blobInfo(id: string) {
    const b = this.blobs.get(id)!;
    return { id, wrapped_key: b.wrapped_key, wrapped_key_iv: b.wrapped_key_iv, size: b.data.length };
  }

  /* A blob's plain bytes (needs `masterKey`) */
  openBlob(id: string): Buffer {
    const b = this.blobs.get(id)!;
    const dec = (s: string) => sodium.from_base64(s, sodium.base64_variants.ORIGINAL);
    const key = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, dec(b.wrapped_key), "blob_key", dec(b.wrapped_key_iv), this.masterKey!);
    const state = sodium.crypto_secretstream_xchacha20poly1305_init_pull(b.data.subarray(0, 24), key);
    const parts: Uint8Array[] = [];
    for (let at = 24; at < b.data.length; at += 65536 + 17)
      parts.push(sodium.crypto_secretstream_xchacha20poly1305_pull(state, b.data.subarray(at, at + 65536 + 17), null).message);
    return Buffer.concat(parts);
  }

  /* TEST_USER with the KDF settings real accounts use (for timing login) */
  useRealKdf() {
    this.auth = makeLoginResponses(true);
  }

  /* Calls matching "METHOD /path" (path may be a RegExp) */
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
    if (this.offline) return route.abort("internetdisconnected");
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, "");

    /* Blob uploads are raw bytes, not JSON */
    const raw = req.headers()["content-type"] === "application/octet-stream" ? req.postDataBuffer() : null;
    const body = raw ? null : ((req.postDataJSON() as Json | null) ?? null);
    this.calls.push({ method: req.method(), path, body, auth: req.headers()["authorization"] ?? null });
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data, headers: CORS });
    const now = new Date().toISOString();
    const key = `${req.method()} ${path}`;
    const bearer = req.headers()["authorization"];
    if (bearer && this.rejected.has(bearer)) return json({ message: "Unauthorized: no rows in result set" }, 401);
    if (this.writesFail && req.method() !== "GET" && path.startsWith("/knot")) return json({ message: "Bad request" }, 400);
    if (req.method() !== "GET" && this.writeDelayMs) await new Promise((r) => setTimeout(r, this.writeDelayMs));

    /* Like the server: an unknown username is 404, a wrong password 401 */
    if (key === "POST /prelogin" || key === "POST /login") {
      if (body!.username !== TEST_USER.username) return json({ message: "User not found" }, 404);
      if (key === "POST /prelogin") return json(this.auth.prelogin);
      if (body!.authHash !== this.auth.authHash) return json({ message: "Wrong credentials" }, 401);
      return json(this.auth.login);
    }
    if (key === "GET /user") return json({ id: "u1", name: "Test User", username: TEST_USER.username, created_at: "2026-09-01T10:00:00Z" });
    if (key === "GET /sessions") return json(this.sessions);
    if (key === "DELETE /sessions") {
      const ended = this.sessions.filter((x) => !x.current).length;
      this.sessions = this.sessions.filter((x) => x.current);
      return json({ ended });
    }
    const sessionId = path.match(/^\/sessions\/([^/]+)$/)?.[1];
    if (sessionId && req.method() === "DELETE") {
      if (!this.sessions.some((x) => x.id === sessionId)) return json({ message: "Session not found" }, 404);
      this.sessions = this.sessions.filter((x) => x.id !== sessionId);
      return route.fulfill({ status: 204, headers: CORS });
    }
    if (key === "POST /logout") {
      this.loggedOut = true;
      return route.fulfill({ status: 204, headers: CORS });
    }

    /**
     * Like the server:
     * + The current password's hash must match (403, not 401, which would end the session)
     * + The new hash, KDF settings and keys replace the old ones
     * + The other sessions end
     */
    if (key === "PUT /user/password") {
      if (body!.current_auth_hash !== this.auth.authHash) return json({ message: "The current password is wrong" }, 403);
      const pub = sodium.from_base64(body!.pub_key_x25519 as string, sodium.base64_variants.ORIGINAL);
      this.auth = {
        authHash: body!.authHash as string,
        prelogin: {
          kdf_salt: body!.kdf_salt as string,
          kdf_iterations: sodium.crypto_pwhash_OPSLIMIT_MODERATE,
          kdf_mem_kib: sodium.crypto_pwhash_MEMLIMIT_MODERATE,
          kdf_algo: sodium.crypto_pwhash_ALG_ARGON2ID13,
        },
        login: {
          encrypted_master_key: body!.encrypted_master_key as string,
          encrypted_master_key_iv: body!.encrypted_master_key_iv as string,
          encrypted_priv_key: body!.encrypted_priv_key as string,
          encrypted_priv_key_iv: body!.encrypted_priv_key_iv as string,
          pub_key_x25519: body!.pub_key_x25519 as string,
          sealed_session_id: b64(sodium.crypto_box_seal(sodium.randombytes_buf(32), pub)),
        },
      };
      const ended = this.sessions.filter((x) => !x.current).length;
      this.sessions = this.sessions.filter((x) => x.current);
      return json({ ended });
    }
    if (key === "POST /register") return this.registerFails ? json({ message: "taken" }, 500) : json({ id: "u1" }, 201);

    /* Blobs, like the server */
    if (key === "GET /blob/quota") return json(this.quota);
    if (path === "/blob" && req.method() === "GET") {
      const tag = new URL(req.url()).searchParams.get("tag");
      const hit = [...this.blobs].find(([, b]) => b.tag && b.tag === tag);
      return hit ? json(this.blobInfo(hit[0])) : json({ message: "Blob not found" }, 404);
    }
    const blob = path.match(/^\/blob\/([^/]+)(\/key)?$/);
    if (blob) {
      const [, id, isKey] = blob;
      const h = req.headers();
      if (req.method() === "PUT") {
        const sha = sodium.to_base64(sodium.crypto_hash_sha256(raw!), sodium.base64_variants.ORIGINAL);
        if (sha !== h["x-blob-sha256"]) return json({ message: "X-Blob-Sha256 doesn't match the body" }, 400);

        /* A retry */
        if (this.blobs.has(id!)) return json(this.blobInfo(id!), 200);
        const tag = h["x-blob-tag"] || null;
        const same = tag && [...this.blobs].find(([, b]) => b.tag === tag);
        if (same) return json(this.blobInfo(same[0]), 409);
        this.blobs.set(id!, { data: raw!, wrapped_key: h["x-blob-key"]!, wrapped_key_iv: h["x-blob-key-iv"]!, sha256: sha, tag });
        return json(this.blobInfo(id!), 201);
      }
      if (!this.blobs.has(id!)) return json({ message: "Blob not found" }, 404);
      if (isKey) return json(this.blobInfo(id!));
      return route.fulfill({ status: 200, body: this.blobs.get(id!)!.data, contentType: "application/octet-stream", headers: CORS });
    }

    if (key === "POST /knot") {
      const id = `k${this.nextId++}`;
      if (this.overQuota(id, body!.blob_ids)) return json({ message: "The knot's images are over its quota", quota: this.quota }, 413);
      if (Array.isArray(body!.blob_ids)) this.knotBlobs.set(id, body!.blob_ids as string[]);
      this.knots.set(id, { ...body, id, key_version: 1, revision: ++this.revision, created_at: now, updated_at: now });
      return json(knotWritten(this.knots.get(id)!), 201);
    }
    if (key === "GET /knot/attr") {
      const rows = [...this.attrs].map(([id, a]) => ({ ...a, knot_id: id }));
      if (this.indexDelayMs) await new Promise((r) => setTimeout(r, this.indexDelayMs));
      return json(rows);
    }
    if (key === "GET /sync") {
      const since = Number(new URL(req.url()).searchParams.get("since"));
      const changed = (row: Json) => (row.revision as number) > since;
      const res = {
        revision: this.revision,
        knot_attributes: [...this.attrs].map(([id, a]) => ({ ...a, knot_id: id })).filter(changed),
        knots: [...this.knots.values()].filter(changed).map((k) => k.id),
        deleted: [...this.deleted].filter(([, r]) => r > since).map(([id]) => id),
        user_attributes: this.userAttrs && changed(this.userAttrs) ? this.userAttrs : null,
      };
      if (this.indexDelayMs) await new Promise((r) => setTimeout(r, this.indexDelayMs));
      return json(res);
    }
    if (key === "GET /knot/trash") {
      const rows = [...this.trash]
        .filter(([, t]) => t.attr)
        .sort(([a], [b]) => this.deleted.get(b)! - this.deleted.get(a)!)
        .map(([id, t]) => ({ ...t.attr, knot_id: id }));
      return json(rows);
    }
    const restore = path.match(/^\/knot\/([^/]+)\/restore$/);
    if (restore && req.method() === "POST") {
      const id = restore[1]!;
      const t = this.trash.get(id);
      if (!t) return json({}, 404);
      const revision = ++this.revision;
      this.trash.delete(id);
      this.deleted.delete(id);
      this.knots.set(id, { ...t.knot, revision });
      if (t.attr) this.attrs.set(id, { ...t.attr, revision });
      return json({ revision, knot_attributes: t.attr ? { ...t.attr, revision, knot_id: id } : null });
    }
    if (path === "/user/attr") {
      const row = this.userAttrs;
      if (req.method() === "GET") return row ? json(row) : json({}, 404);
      if (req.method() === "POST" && row) return json({ message: "exists" }, 409);
      if (req.method() === "PUT" && !row) return json({}, 404);
      if (req.method() === "PUT" && body!.revision !== row!.revision) return json(row, 409);
      this.userAttrs = {
        user_id: "u1",
        data: body!.data,
        data_iv: body!.data_iv,
        key_version: 1,
        revision: ++this.revision,
        updated_at: now,
      };
      return json({ revision: this.userAttrs.revision, updated_at: now }, req.method() === "POST" ? 201 : 200);
    }

    const attr = path.match(/^\/knot\/([^/]+)\/attr$/);
    if (attr) {
      const id = attr[1]!;
      if (req.method() === "GET") return this.attrs.has(id) ? json({ ...this.attrs.get(id), knot_id: id }) : json({}, 404);
      if (!this.knots.has(id)) return json({}, 404);
      this.attrs.set(id, { ...body, owner_id: "u1", key_version: 1, revision: ++this.revision, updated_at: now });
      return json({ knot_id: id, revision: this.revision, updated_at: now }, req.method() === "POST" ? 201 : 200);
    }

    const knot = path.match(/^\/knot\/([^/]+)$/);
    if (knot) {
      const id = knot[1]!;
      if (!this.knots.has(id)) return json({}, 404);
      if (req.method() === "GET") return json(this.knots.get(id));
      if (req.method() === "DELETE") {
        /* Soft delete: hidden from everything but GET /sync's `deleted` and the trash */
        this.trash.set(id, { knot: this.knots.get(id)!, attr: this.attrs.get(id) });
        this.knots.delete(id);
        this.attrs.delete(id);
        this.deleted.set(id, ++this.revision);
        return json({ revision: this.revision });
      }

      /* Like the server: an update based on an old revision gets 409 and the current knot */
      if (typeof body!.revision === "number" && body!.revision !== this.knots.get(id)!.revision)
        return json(this.knots.get(id), 409);
      if (this.overQuota(id, body!.blob_ids)) return json({ message: "The knot's images are over its quota", quota: this.quota }, 413);
      if (Array.isArray(body!.blob_ids)) this.knotBlobs.set(id, body!.blob_ids as string[]);
      this.knots.set(id, { ...this.knots.get(id), ...body, id, revision: ++this.revision, updated_at: now });
      return json(knotWritten(this.knots.get(id)!));
    }

    return json({ message: "not mocked" }, 404);
  }
}
