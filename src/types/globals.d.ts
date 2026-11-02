import type { KnotAttributesData, KnotAttributesRow, KnotMeta } from "@/lib/FMK/crypto";
import type { Editor } from "@tiptap/core";

interface FMKSession {
  session_id: Uint8Array;
  master_key: Uint8Array;
}

// Login and Register
interface FMKAuth {
  login: (
    username: string,
    password: string,
    onStep?: (step: import("@/lib/FMK/api").AuthStep) => void,
    remember?: boolean,
  ) => Promise<FMKSession>; // rejects with a LoginError
  register: (
    name: string,
    username: string,
    password: string,
    onStep?: (step: import("@/lib/FMK/api").AuthStep) => void,
  ) => Promise<boolean>;
}

// [Registration] Raw (unencoded) data related to encryption for a user
interface FMKNewUserEncryptionDataRaw {
  authHash: Uint8Array;
  kdf_salt: Uint8Array;
  encrypted_master_key: Uint8Array;
  encrypted_master_key_iv: Uint8Array;
  pub_key_x25519: Uint8Array;
  encrypted_priv_key: Uint8Array;
  encrypted_priv_key_iv: Uint8Array;
}

// [Registration] B64Encoded data related to encryption for a user
interface FMKNewUserEncryptionDataEncoded {
  authHash: string;
  kdf_salt: string;
  encrypted_master_key: string;
  encrypted_master_key_iv: string;
  pub_key_x25519: string;
  encrypted_priv_key: string;
  encrypted_priv_key_iv: string;
}

/**
 * Knot (document) as returned by the server
 * Note: bytes are base64-encoded
 */
interface Knot {
  id: string;
  owner_id: string;
  encrypted_content: string;
  encrypted_content_iv: string;
  wrapped_knot_key: string;
  wrapped_knot_key_iv: string;
  encrypted_title: string;
  encrypted_title_iv: string;
  key_version: number;
  // The user's revision when this knot was last written (see the API's "Revisions & sync")
  revision: number;
  created_at: string;
  updated_at: string;
}

// [Login] Error messages
interface LoginError {
  message: "user not found" | "wrong credentials" | "no connection";
}

// Options for each API request
interface FMKRequestOptions {
  /**
   * If true, we send the session's Bearer header
   * (default: true. Should be false for register, prelogin and login)
   */
  auth?: boolean;
  /**
   * Let the request finish if the page closes (autosave).
   * Note: Browser will cap the body at 64 KB
   */
  keepalive?: boolean;
}

// A non-2xx API response
interface FMKApiError extends Error {
  status: number;
  // Parsed JSON response, if any
  body: unknown;
}

/**
 *
 * The server API for FMK
 *
 * Details:
 * + Paths are relative to `baseUrl` (e.g. "/knot/abc/attr").
 * + Bodies are JSON (both ways).
 * + Empty responses (e.g. 204) resolve to `undefined`.
 * + The call rejects with an FMKApiError on a non-2xx response
 */
interface FMKAPI {
  readonly baseUrl: string;
  get<T>(path: string, options?: FMKRequestOptions): Promise<T>;
  post<T = void>(path: string, body: unknown, options?: FMKRequestOptions): Promise<T>;
  put<T = void>(path: string, body: unknown, options?: FMKRequestOptions): Promise<T>;
  delete<T = void>(path: string, options?: FMKRequestOptions): Promise<T>;
  /**
   * Raw bytes both ways (blobs):
   * + GET fetches the bytes from the API.
   * + PUT sends bytes to the API, with extra headers, and reports its progress (0 to 1, fractional)
   */
  getBytes(path: string, options?: FMKRequestOptions): Promise<Uint8Array>;
  putBytes<T = void>(
    path: string,
    body: Uint8Array,
    headers: Record<string, string>,
    onProgress?: (fraction: number) => void,
  ): Promise<T>;
}

// Knot card colors
interface KnotColor {
  readonly name: string;
  readonly swatch: string;
  readonly card: string;
}

// FMK Core Utils (consolidates API, Auth, and encryption/decryption functionality)
interface FMKCore {
  b64enc: (bytes: Uint8Array) => string;
  b64enc_urlsafe: (bytes: Uint8Array) => string;
  b64dec: (encodedString: string) => Uint8Array;
  b64dec_urlsafe: (encodedString: string) => Uint8Array;
  api: FMKAPI;
  auth: FMKAuth;
  crypto: {
    generateMasterSecret: (
      password: string,
      kdf_salt: Uint8Array,
      kdf_iterations: number,
      kdf_mem_kib: number,
      kdf_algo: number,
    ) => Promise<Uint8Array>;
    generateAuthHash: (masterSecret: Uint8Array) => Uint8Array;
    generateUserEncryptionData: (
      password: string,
      masterKey?: Uint8Array,
    ) => Promise<FMKNewUserEncryptionDataEncoded>;
    seal: (plain: string | Uint8Array, key: Uint8Array, ad: string) => { data: string; iv: string };
    open: (data: string, iv: string, key: Uint8Array, ad: string) => Uint8Array;
    decryptAttributes: (row: KnotAttributesRow, masterKey: Uint8Array) => KnotAttributesData;
    unwrapKnotKey: (
      knot: { wrapped_knot_key: string; wrapped_knot_key_iv: string },
      masterKey: Uint8Array,
    ) => Uint8Array;
    decryptContent: (
      knot: { encrypted_content: string; encrypted_content_iv: string },
      knotKey: Uint8Array,
    ) => string;
    titleOf: (md: string) => string;
    previewOf: (md: string) => string;
    DEFAULT_META: KnotMeta;
  };
  colors: {
    KNOT_COLORS: readonly KnotColor[];
    cardColorClass: (color: string | null | undefined, fallback?: string) => string;
  };
}

declare global {
  interface Window {
    editor?: Editor;
    FMK?: FMKCore;
  }
}

export {
  FMKAPI,
  FMKApiError,
  FMKNewUserEncryptionDataEncoded,
  FMKNewUserEncryptionDataRaw,
  FMKRequestOptions,
  FMKSession,
  Knot,
  LoginError
};

