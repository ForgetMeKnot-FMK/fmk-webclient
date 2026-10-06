import type { Editor } from "@tiptap/core";

interface FMKSession {
  session_id: Uint8Array;
  master_key: Uint8Array;
}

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

interface FMKNewUserEncryptionDataRaw {
  authHash: Uint8Array;
  kdf_salt: Uint8Array;
  encrypted_master_key: Uint8Array;
  encrypted_master_key_iv: Uint8Array;
  pub_key_x25519: Uint8Array;
  encrypted_priv_key: Uint8Array;
  encrypted_priv_key_iv: Uint8Array;
}

interface FMKNewUserEncryptionDataEncoded {
  authHash: string;
  kdf_salt: string;
  encrypted_master_key: string;
  encrypted_master_key_iv: string;
  pub_key_x25519: string;
  encrypted_priv_key: string;
  encrypted_priv_key_iv: string;
}

// Knot (document) as returned by the server; []byte fields arrive base64-encoded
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

interface LoginError {
  message: "user not found" | "wrong credentials" | "no connection";
}

// Options for one API request
interface FMKRequestOptions {
  // Send the session's Bearer header (default true; false for register, prelogin and login)
  auth?: boolean;
  // Let the request finish if the page closes (autosave). Browsers cap such bodies at 64 KB
  keepalive?: boolean;
}

// A non-2xx API response
interface FMKApiError extends Error {
  status: number;
  // The parsed JSON response, if any
  body: unknown;
}

// The server API. Paths are relative to `baseUrl` (e.g. "/knot/abc/attr"); bodies are JSON both
// ways, and an empty response (e.g. 204) resolves to undefined. Every call rejects with an
// FMKApiError on a non-2xx response
interface FMKAPI {
  readonly baseUrl: string;
  get<T>(path: string, options?: FMKRequestOptions): Promise<T>;
  post<T = void>(path: string, body: unknown, options?: FMKRequestOptions): Promise<T>;
  put<T = void>(path: string, body: unknown, options?: FMKRequestOptions): Promise<T>;
  delete<T = void>(path: string, options?: FMKRequestOptions): Promise<T>;
}

interface FMKCrypto {
  generateMasterSecret: (
    password: string,
    kdf_salt: Uint8Array,
    kdf_iterations: number,
    kdf_mem_kib: number,
    kdf_algo: number,
  ) => Promise<Uint8Array>;

  generateAuthHash: (masterSecret: Uint8Array) => Uint8Array;

  encryptString: (token: string) => { data: Uint8Array; iv: Uint8Array };
  decryptString: (data: Uint8Array, iv: Uint8Array) => string;
}

// Knots
interface KnotMeta {
  color: string | null;
  pinned: boolean;
  order: number | null;
  tags: string[];
  labels: string[];
  category: string | null;
}

// Client-only JSON, encrypted under the master key into knot_attributes.data
interface KnotAttributesData extends KnotMeta {
  title: string;
  preview: string;
}

// knot_attributes row as returned by the server ([]byte fields base64-encoded)
interface KnotAttributesRow {
  knot_id: string;
  owner_id: string;
  data: string;
  data_iv: string;
  key_version: number;
  revision: number;
  updated_at: string;
}

interface KnotColor {
  readonly name: string;
  readonly swatch: string;
  readonly card: string;
}

interface FMKCore {
  b64enc: (bytes: Uint8Array) => string;
  b64enc_urlsafe: (bytes: Uint8Array) => string;
  b64dec: (encodedString: string) => Uint8Array;
  b64dec_urlsafe: (encodedString: string) => Uint8Array;
  api: FMKAPI;
  auth: {
    // Rejects with a LoginError
    login: (
      username: string,
      password: string,
      onStep?: (step: import("@/lib/FMK/api").AuthStep) => void,
    ) => Promise<FMKSession>;
    register: (
      name: string,
      username: string,
      password: string,
      onStep?: (step: import("@/lib/FMK/api").AuthStep) => void,
    ) => Promise<boolean>;
  };
  crypto: {
    generateMasterSecret: (
      password: string,
      kdf_salt: Uint8Array,
      kdf_iterations: number,
      kdf_mem_kib: number,
      kdf_algo: number,
    ) => Promise<Uint8Array>;
    generateAuthHash: (masterSecret: Uint8Array) => Uint8Array;
    generateUserEncryptionData: (password: string) => Promise<FMKNewUserEncryptionDataEncoded>;
    encryptString: (payload: string) => { data: Uint8Array; iv: Uint8Array };
    decryptString: (data: Uint8Array, iv: Uint8Array) => string;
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
  // Development only (see RichEditor.vue and lib/FMK/index.ts)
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

