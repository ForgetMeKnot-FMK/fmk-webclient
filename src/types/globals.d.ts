import type { Editor } from "@vizel/core";

interface FMKSession {
  session_id: Uint8Array;
  master_key: Uint8Array;
}

interface FMKAuth {
  login: (username: string, password: string) => Promise<FMKSession | LoginError>;
  register: (name: string, username: string, password: string) => Promise<void>;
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
}

interface LoginError {
  message: string;
}

interface FMKAPI {
  BASE_URL: string;
  req: (endpoint: string, payload: object) => Promise<Response>;
}

interface FMKCrypto {
  generateMasterSecret: (
    password: string,
    kdf_salt: Uint8Array,
    kdf_iterations: number,
    kdf_mem_kib: number,
    kdf_algo: number,
  ) => Uint8Array;

  generateAuthHash: (masterSecret: Uint8Array) => Uint8Array;

  encryptString: (token: string) => { data: Uint8Array; iv: Uint8Array };
  decryptString: (data: Uint8Array, iv: Uint8Array) => string;
}

interface FMKCore {
  b64enc: (bytes: Uint8Array<ArrayBufferLike>) => string;
  b64enc_urlsafe: (bytes: Uint8Array) => string;
  b64dec: (encodedString: string) => Uint8Array;
  b64dec_urlsafe: (encodedString: string) => Uint8Array;
  api: FMKAPI;
  auth: FMKAuth;
  crypto: FMKCrypto;
}

declare global {
  interface Window {
    editor: Editor;
    FMK: FMKCore;
    initFMK: () => void;
  }
}

export {
  FMKNewUserEncryptionDataEncoded,
  FMKNewUserEncryptionDataRaw,
  FMKSession,
  Knot,
  LoginError
};

