import { useSessionStore } from "@/stores/session";
import type {
  FMKAPI,
  FMKApiError,
  FMKRequestOptions,
  FMKSession,
  LoginError,
} from "@/types/globals";
import axios, { isAxiosError } from "axios";
import sodium from "libsodium-wrappers-sumo";
import {
  b64dec,
  b64enc,
  generateAuthHash,
  generateMasterSecret,
  generateUserEncryptionData,
  wipe,
} from "./crypto";

/**
 **************************************************************************************************
 ****************************************** Configuration *****************************************
 **************************************************************************************************
 */

/**
 * API Base URL is currently set to be `<host>:<port>/api/v1`
 *
 * TODO: Need to restructure the versioning thing later
 */
const BASE_URL: string = `${import.meta.env.VITE_API_BASE_URL}/api/v1`;

/**
 **************************************************************************************************
 ******************************************** Requests ********************************************
 **************************************************************************************************
 */

/**
 * A non-2xx response from the API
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

/**
 * Function to be called when the server rejects a session (401) with a bearer header
 * This function is set by `App.vue`, initialized to `null` here
 */
let unauthorizedHandler: ((rejected: string | undefined) => void) | null = null;
const onUnauthorized = (handler: (rejected: string | undefined) => void) => {
  unauthorizedHandler = handler;
};

/* JSON parser utility, just returns `undefined` when parsing fails */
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
 * @param {string} method HTTP method [`GET` | `POST` | `PUT` | `DELETE`]
 * @param {string} path request endpoint relative to `BASE_URL` (e.g. `/knot/abc/attr`)
 * @param {unknown} body JSON payload
 * @param {FMKRequestOptions} options options, such as keepalive, auth, etc.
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
  if (res.status === 401 && auth) unauthorizedHandler?.(headers.Authorization);
  if (!res.ok) throw new ApiError(res.status, method, path, parseJson(text));

  return (text ? JSON.parse(text) : undefined) as T;
};

/**
 * Sends a request to send/recieve raw bytes (blobs)
 *
 * @param {string} method [`GET` | `PUT`]
 * @param {string} path request endpoint relative to `BASE_URL` (e.g. `/knot/abc/attr`)
 * @param {Uint8Array | undefined} body blob bytes to send (if any)
 * @param {Record<string, string>} extra additional headers (e.g. `X-Blob-Key`)
 * @param {FMKRequestOptions} options options, such as keepalive, auth, etc.
 * @returns {Promise<Response>} the API response
 * @throws {ApiError} On any non-2xx response (with the parsed JSON body, if any)
 */
const requestRaw = async (
  method: string,
  path: string,
  body: Uint8Array | undefined,
  extra: Record<string, string>,
  { auth = true, keepalive = false }: FMKRequestOptions = {},
): Promise<Response> => {
  const headers: Record<string, string> = { ...extra };
  if (body) headers["Content-Type"] = "application/octet-stream";
  if (auth) Object.assign(headers, useSessionStore().authHeaders);
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    keepalive,
    body: body as BodyInit | undefined,
  });
  if (res.status === 401 && auth) unauthorizedHandler?.(headers.Authorization);
  if (!res.ok) throw new ApiError(res.status, method, path, parseJson(await res.text()));
  return res;
};

/**
 * Uploads a blob, and reports percentage progress.
 * Note: Using axios here, since fetch can't do upload progress
 *
 * @param {string} path request endpoint relative to `BASE_URL` (e.g. `/knot/abc/attr`)
 * @param {Uint8Array} body blob bytes
 * @param {Record<string, string>} extra additional headers (e.g. `X-Blob-Key`)
 * @param {(fraction: number) => void} [onProgress] callback function for progress report
 * @returns {Promise<T>} Parsed JSON response, `undefined` when empty
 * @throws {ApiError} On a non-2xx response.
 *          This is a `TypeError` instead when the server can't be reached
 *          (like fetch, so the outbox knows to wait)
 */
const uploadBytes = async <T>(
  path: string,
  body: Uint8Array,
  extra: Record<string, string>,
  onProgress?: (fraction: number) => void,
): Promise<T> => {
  const headers: Record<string, string> = {
    ...extra,
    "Content-Type": "application/octet-stream",
    ...useSessionStore().authHeaders,
  };
  try {
    const res = await axios.put(`${BASE_URL}${path}`, body, {
      headers,
      transformRequest: (data) => data,
      onUploadProgress: (e) => e.total && onProgress?.(e.loaded / e.total),
    });
    return res.data as T;
  } catch (e) {
    if (!isAxiosError(e) || !e.response) throw new TypeError(`PUT ${path}: network error`);
    if (e.response.status === 401) unauthorizedHandler?.(headers.Authorization);
    throw new ApiError(e.response.status, "PUT", path, e.response.data);
  }
};

/**
 * The server API, see the `FMKAPI` type definition for details
 */
const api: FMKAPI = {
  baseUrl: BASE_URL,
  get: (path, options) => request("GET", path, undefined, options),
  post: (path, body, options) => request("POST", path, body, options),
  put: (path, body, options) => request("PUT", path, body, options),
  delete: (path, options) => request("DELETE", path, undefined, options),
  getBytes: async (path, options) =>
    new Uint8Array(await (await requestRaw("GET", path, undefined, {}, options)).arrayBuffer()),
  putBytes: (path, body, headers, onProgress) => uploadBytes(path, body, headers, onProgress),
};

/**
 **************************************************************************************************
 ***************************************** Auth + Security ****************************************
 **************************************************************************************************
 */

/**
 * What the login, registration, or a password-change process is doing at the moment.
 * This is to show the progress on the UI (see `onStep`).
 *
 * Steps:
 * + prelogin:  fetching the KDF settings before the final login process, uses: POST `/prelogin`
 * + derive:    the KDF key derivation process, using Argon2 (slow process, done with a worker)
 * + verify:    the final/actual login process, uses: POST `/login`
 * + unlock:    opening the wrapped keys and the session using the derived keys
 * + send:      the registration process, uses: POST `/register`
 * + save:      the password change process, uses: PUT `/user/password`
 */
export type AuthStep = "prelogin" | "derive" | "verify" | "unlock" | "send" | "save";

/**
 * Password change failure
 *
 * Can happen when:
 * + The current password is incorrect
 * + The server cannot be reached or the request was refused for some reason
 */
export type PasswordChangeError = { message: "wrong password" | "no connection" };

/**
 * API response to the `/prelogin` request
 *
 * This contains the KDF parameters the user registered with
 */
type PreloginResponse = {
  kdf_salt: string;
  kdf_iterations: number;
  kdf_mem_kib: number;
  kdf_algo: number;
};

// `/login` response (base64): the account keys wrapped with the stretched KEK,
// and the session id sealed to the user's X25519 public key

/**
 * API response to the `/login` request
 *
 * Notes:
 * + The fields are keys and salt values, where the keys are wrapped with the stretched KEK.
 * + The response also contains the session ID, which is sealed using the user's public key
 */
type LoginResponse = {
  encrypted_master_key: string;
  encrypted_master_key_iv: string;
  encrypted_priv_key: string;
  encrypted_priv_key_iv: string;
  pub_key_x25519: string;
  sealed_session_id: string;
};

/**
 * Registers a new user
 *
 * Notes: All key material must be generated on the client!
 *
 * @param {string} name Display name, from user input
 * @param {string} username Username, from user input
 * @param {string} password Plaintext password, from user input
 * @param {(step: AuthStep) => void} [onStep] Called as each step starts, for showing progress
 *
 * @returns {Promise<boolean>} Whether the account was created
 */
const register = async (
  name: string,
  username: string,
  password: string,
  onStep?: (step: AuthStep) => void,
): Promise<boolean> => {
  onStep?.("derive");
  const userData = { name, username, ...(await generateUserEncryptionData(password)) };
  onStep?.("send");

  try {
    await api.post("/register", userData, { auth: false });
  } catch (e) {
    console.error("[reg]", "registration failed", e);
    return false;
  }

  console.log("[reg]", "registration successful");
  return true;
};

/**
 * Unwraps the account keys from a `/login` response, and opens the sealed session ID with them
 *
 * @param {Uint8Array} masterSecret The client-side master secret, derived from the password
 * @param {LoginResponse} res The `/login` response
 *
 * @returns {FMKSession} The session ID and the master key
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
    sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      b64dec(data),
      null,
      b64dec(iv),
      stretchedKEK,
    );

  /**
   * We keep only the following:
   * + The master key
   * + The session ID
   *
   * Everything else must be wiped.
   * The wipe must happen on failure as well.
   */
  let priv_key_x25519: Uint8Array | null = null;
  try {
    priv_key_x25519 = unwrap(res.encrypted_priv_key, res.encrypted_priv_key_iv);
    const master_key = unwrap(res.encrypted_master_key, res.encrypted_master_key_iv);
    const session_id = sodium.crypto_box_seal_open(
      b64dec(res.sealed_session_id),
      b64dec(res.pub_key_x25519),
      priv_key_x25519,
    );
    return { session_id, master_key };
  } finally {
    wipe(stretchedKEK, priv_key_x25519);
  }
};

/**
 * Turns a failed `/prelogin` or `/login` request into a `LoginError`.
 *
 * Error codes in responses:
 * + 4xx: Wrong username/password, refused
 * + any other non-2xx code: No connection, need to try again (e.g. Offline, server error, etc.)
 *
 * @param {unknown} e Whatever was thrown by the request
 * @param {LoginError["message"]} refused The error for a `4xx` response
 * @returns {LoginError} The error to throw
 */
const loginError = (e: unknown, refused: LoginError["message"]): LoginError => {
  const message = e instanceof ApiError && e.status < 500 ? refused : "no connection";
  console.error("[login]", message, e);
  return { message };
};

/**
 * Logs a user in
 *
 * Steps:
 *  1. `/prelogin`: fetch the user's KDF parameters, and recompute the master secret and `authHash`
 *  2. `/login`: prove the password with the `authHash`
 *  3. Unwrap the account keys and open the session id (see `openLoginResponse`)
 *
 * @param {string} username Username, from user input
 * @param {string} password Plaintext password, from user input
 * @param {(step: AuthStep) => void} [onStep] Called as each step starts, for showing progress
 * @param {boolean} [remember] "Remember me": the server persists the session for 1 month
 *
 * @returns {Promise<FMKSession>} The session ID and the master key
 * @throws {LoginError} `user not found` (prelogin), `wrong credentials` (login), or `no connection`
 */
const login = async (
  username: string,
  password: string,
  onStep?: (step: AuthStep) => void,
  remember = false,
): Promise<FMKSession> => {
  onStep?.("prelogin");
  /**
   * Step 1: Prelogin
   */
  let prelogin: PreloginResponse;
  try {
    prelogin = await api.post<PreloginResponse>("/prelogin", { username }, { auth: false });
  } catch (e) {
    throw loginError(e, "user not found");
  }

  console.log("[login]", "prelogin complete, proceeding with next step");
  onStep?.("derive");

  const masterSecret = await generateMasterSecret(
    password,
    b64dec(prelogin.kdf_salt),
    prelogin.kdf_iterations,
    prelogin.kdf_mem_kib,
    prelogin.kdf_algo,
  );
  /**
   * The master secret must be wiped once the keys are unwrapped, or if the login fails
   */
  try {
    return await verifyAndUnlock(username, masterSecret, remember, onStep);
  } finally {
    wipe(masterSecret);
  }
};

/**
 * The login and unwrapping process after prelogin
 *
 * Steps:
 * 1. Prove the password (`/login`),
 * 2. Wnwrap the keys and the session ID.
 *
 * @param {string} username Username, from user input
 * @param {Uint8Array} masterSecret The master secret, derived from the password
 * @param {boolean} remember "Remember me" switch, from user input
 * @param {(step: AuthStep) => void} [onStep] Called as each step starts
 * @returns {Promise<FMKSession>} The session ID and the master key
 * @throws {LoginError} `wrong credentials`, or `no connection`
 */
const verifyAndUnlock = async (
  username: string,
  masterSecret: Uint8Array,
  remember: boolean,
  onStep?: (step: AuthStep) => void,
): Promise<FMKSession> => {
  const authHash = b64enc(generateAuthHash(masterSecret));

  /**
   * Step 2: Login
   */
  console.log("[login]", "hash computed, attempting login");
  onStep?.("verify");

  let loginResponse: LoginResponse;
  try {
    loginResponse = await api.post<LoginResponse>(
      "/login",
      { username, authHash, remember },
      { auth: false },
    );
  } catch (e) {
    throw loginError(e, "wrong credentials");
  }

  /**
   * Step 3: Unwrap the keys and the session ID
   */
  console.log("[login]", "login successful, unsealing session ID...");
  onStep?.("unlock");

  return openLoginResponse(masterSecret, loginResponse);
};

/**
 * Changes the logged-in user's password
 *
 * What changes:
 * + Wrapped keys related to the user's credentials
 * + IVs related to the user's credentials
 * + Master secret (since its derived from the new password)
 * + Auth Hash
 *
 * What DOES NOT change:
 * + Master key (only its wrapped version changes)
 *
 * Steps:
 * 1. `/prelogin`: the current KDF settings.
 *    Argon2 of the current password gives the auth hash.
 *    The server checks this value.
 * 2. Argon2 of the new password, with a new salt, and:
 *    + a new auth hash
 *    + the master key wrapped again
 *    + a new X25519 key pair (its only current use is sealing the session ID at login)
 * 3. `PUT /user/password`.
 *    The server checks the current hash (403 when wrong),
 *    saves the rest, and ends the user's other sessions.
 *
 * Example:
 *  `changePassword("ana", "old pass 1", "new pass 2", key)`
 *  will resolve to 2 when two other devices were logged out.
 *
 * @param {string} username The user's username (needed to find the KDF settings)
 * @param {string} current The current password
 * @param {string} next The new password
 * @param {Uint8Array} masterKey The account's master key (must not be wiped!)
 * @param {(step: AuthStep) => void} [onStep] Called as each step starts, for showing progress
 * @returns {Promise<number>} How many other sessions ended due to this password change
 * @throws {PasswordChangeError} `wrong password`, or `no connection`
 */
const changePassword = async (
  username: string,
  current: string,
  next: string,
  masterKey: Uint8Array,
  onStep?: (step: AuthStep) => void,
): Promise<number> => {
  const failed = (e: unknown): PasswordChangeError => {
    const wrong = e instanceof ApiError && e.status === 403;
    console.error("[password]", wrong ? "wrong password" : "failed", e);
    return { message: wrong ? "wrong password" : "no connection" };
  };

  onStep?.("prelogin");
  let prelogin: PreloginResponse;
  try {
    prelogin = await api.post<PreloginResponse>("/prelogin", { username }, { auth: false });
  } catch (e) {
    throw failed(e);
  }

  onStep?.("derive");
  const masterSecret = await generateMasterSecret(
    current,
    b64dec(prelogin.kdf_salt),
    prelogin.kdf_iterations,
    prelogin.kdf_mem_kib,
    prelogin.kdf_algo,
  );
  let currentAuthHash: string;
  try {
    currentAuthHash = b64enc(generateAuthHash(masterSecret));
  } finally {
    wipe(masterSecret);
  }
  const fresh = await generateUserEncryptionData(next, masterKey);

  onStep?.("save");
  try {
    const res = await api.put<{ ended: number }>("/user/password", {
      current_auth_hash: currentAuthHash,
      ...fresh,
    });
    return res.ended;
  } catch (e) {
    throw failed(e);
  }
};

export { api, ApiError, changePassword, login, onUnauthorized, register };
