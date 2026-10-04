import { useSessionStore } from "@/stores/session";
import type {
  FMKAPI,
  FMKApiError,
  FMKRequestOptions,
  FMKSession,
  LoginError,
} from "@/types/globals";
import sodium from "libsodium-wrappers-sumo";
import {
  b64dec,
  b64enc,
  generateAuthHash,
  generateMasterSecret,
  generateUserEncryptionData,
} from "./crypto";

/**
 * Config
 */

const BASE_URL: string = `${import.meta.env.VITE_API_BASE_URL}/api/v1`;

/**
 * Requests
 */

/**
 * A non-2xx response from the API; `status` lets callers tell failures apart, and `body` is
 * the parsed JSON response, if any (a `409` on `PUT /user/attr` sends the current row)
 */
class ApiError extends Error implements FMKApiError {
  status: number;
  body: unknown;

  constructor(status: number, method: string, path: string, body: unknown) {
    super(`${method} ${path}: HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

const parseJson = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Sends one JSON request to the API
 *
 * @param {string} method HTTP method (`GET`, `POST`, `PUT` or `DELETE`)
 * @param {string} path Endpoint path, relative to `BASE_URL` (e.g. `/knot/abc/attr`)
 * @param {unknown} body JSON payload; nothing is sent when `undefined`
 * @param {FMKRequestOptions} options `auth` (default `true`): send the session's Bearer header;
 *                                    `keepalive`: let the request finish if the page closes
 *
 * @returns {Promise<T>} The parsed JSON response, or `undefined` when it's empty (e.g. `204`)
 * @throws {ApiError} On any non-2xx response (with the parsed response `body`, if any)
 */
const request = async <T>(
  method: string,
  path: string,
  body: unknown,
  { auth = true, keepalive = false }: FMKRequestOptions = {},
): Promise<T> => {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) Object.assign(headers, useSessionStore().authHeaders);

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    keepalive,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new ApiError(res.status, method, path, parseJson(text));

  return (text ? JSON.parse(text) : undefined) as T;
};

/**
 * The server API (also exposed as `window.FMK.api`); see `FMKAPI` for the contract
 */
const api: FMKAPI = {
  baseUrl: BASE_URL,
  get: (path, options) => request("GET", path, undefined, options),
  post: (path, body, options) => request("POST", path, body, options),
  put: (path, body, options) => request("PUT", path, body, options),
  delete: (path, options) => request("DELETE", path, undefined, options),
};

/**
 * Auth
 */

// `/prelogin` response: the KDF parameters the user registered with
type PreloginResponse = {
  kdf_salt: string;
  kdf_iterations: number;
  kdf_mem_kib: number;
  kdf_algo: number;
};

// `/login` response (base64): the account keys wrapped with the stretched KEK,
// and the session id sealed to the user's X25519 public key
type LoginResponse = {
  encrypted_master_key: string;
  encrypted_master_key_iv: string;
  encrypted_priv_key: string;
  encrypted_priv_key_iv: string;
  pub_key_x25519: string;
  sealed_session_id: string;
};

/**
 * Registers a new user. All key material is generated client-side; the password never leaves
 * the device (only the `authHash` derived from it does)
 *
 * @param {string} name Display name, from user input
 * @param {string} username Username, from user input
 * @param {string} password Plaintext password, recieved from user input
 *
 * @returns {Promise<void>} Resolves when done; a failure is logged, not thrown
 */
const register = async (name: string, username: string, password: string): Promise<void> => {
  const userData = { name, username, ...generateUserEncryptionData(password) };

  try {
    await api.post("/register", userData, { auth: false });
  } catch (e) {
    console.error("[reg]", "registration failed", e);
    return;
  }

  // TODO: Question - Should we do sth with the registration response?

  console.log("[reg]", "registration successful");
};

/**
 * Unwraps the account keys from a `/login` response, and opens the sealed session id with them
 *
 * @param {Uint8Array} masterSecret The client-side master secret, derived from the password
 * @param {LoginResponse} res The `/login` response
 *
 * @returns {FMKSession} The session id and the master key (raw bytes)
 */
const openLoginResponse = (masterSecret: Uint8Array, res: LoginResponse): FMKSession => {
  // Key length in bytes
  const stretchedKEKLength = 32;

  const stretchedKEK = sodium.crypto_kdf_derive_from_key(
    stretchedKEKLength,
    1,
    "fmk_encr",
    masterSecret,
  );
  const unwrap = (data: string, iv: string) =>
    sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, b64dec(data), null, b64dec(iv), stretchedKEK);

  const priv_key_x25519 = unwrap(res.encrypted_priv_key, res.encrypted_priv_key_iv);
  const master_key = unwrap(res.encrypted_master_key, res.encrypted_master_key_iv);

  const session_id = sodium.crypto_box_seal_open(
    b64dec(res.sealed_session_id),
    b64dec(res.pub_key_x25519),
    priv_key_x25519,
  );

  return { session_id, master_key };
};

/**
 * Logs a user in, in 3 steps:
 *
 *  (1) `/prelogin`: fetch the user's KDF parameters, and recompute the master secret and `authHash`
 *  (2) `/login`: prove the password with the `authHash`
 *  (3) Unwrap the account keys and open the session id (see `openLoginResponse`)
 *
 * @param {string} username Username, from user input
 * @param {string} password Plaintext password, recieved from user input
 *
 * @returns {Promise<FMKSession>} The session id and the master key (raw bytes)
 * @throws {LoginError} `user not found` (prelogin failed) or `wrong credentials` (login failed)
 */
const login = async (username: string, password: string): Promise<FMKSession> => {
  /**
   * Step 1: Prelogin
   */
  let prelogin: PreloginResponse;
  try {
    prelogin = await api.post<PreloginResponse>("/prelogin", { username }, { auth: false });
  } catch {
    console.error("[login][error]", "user not found");
    throw { message: "user not found" } as LoginError;
  }

  console.log("[login]", "prelogin complete, proceeding with next step");

  const masterSecret = generateMasterSecret(
    password,
    b64dec(prelogin.kdf_salt),
    prelogin.kdf_iterations,
    prelogin.kdf_mem_kib,
    prelogin.kdf_algo,
  );
  const authHash = b64enc(generateAuthHash(masterSecret));

  /**
   * Step 2: Login
   */
  console.log("[login]", "hash computed, attempting login");

  let loginResponse: LoginResponse;
  try {
    loginResponse = await api.post<LoginResponse>("/login", { username, authHash }, { auth: false });
  } catch {
    console.error("[login]", "wrong credentials");
    throw { message: "wrong credentials" } as LoginError;
  }

  /**
   * Step 3: Unwrap the keys and the session id
   */
  console.log("[login]", "login successful, unsealing session ID...");

  return openLoginResponse(masterSecret, loginResponse);
};

export { api, ApiError, login, register };
