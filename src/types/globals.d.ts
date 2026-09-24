interface FMKSession {
  session_id: Uint8Array;
}

interface FMKAuth {
  login: (username: string, password: string) => Promise<FMKSession | LoginError>;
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
}

interface FMKCore {
  b64enc: (bytes: Uint8Array<ArrayBufferLike>) => string;
  b64dec: (encodedString: string) => Uint8Array;
  api: FMKAPI;
  auth: FMKAuth;
  crypto: FMKCrypto;
}

declare global {
  interface Window {
    FMK: FMKCore;
    initFMK: () => void;
  }
}

export { FMKSession, LoginError };
