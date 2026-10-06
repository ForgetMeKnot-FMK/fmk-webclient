import * as api from "./api";
import * as colors from "./colors";
import * as crypto from "./crypto";

// Every helper is importable from its module (e.g. "@/lib/FMK/crypto"), and also available on
// the FMK namespace (window.FMK in development)
const FMK = {
  b64enc: crypto.b64enc,
  b64enc_urlsafe: crypto.b64enc_urlsafe,
  b64dec: crypto.b64dec,
  b64dec_urlsafe: crypto.b64dec_urlsafe,
  api: api.api,
  auth: {
    login: api.login,
    register: api.register,
  },
  crypto: {
    generateMasterSecret: crypto.generateMasterSecret,
    generateAuthHash: crypto.generateAuthHash,
    generateUserEncryptionData: crypto.generateUserEncryptionData,
    encryptString: crypto.encryptString,
    decryptString: crypto.decryptString,
    seal: crypto.seal,
    open: crypto.open,
    decryptAttributes: crypto.decryptAttributes,
    unwrapKnotKey: crypto.unwrapKnotKey,
    decryptContent: crypto.decryptContent,
    titleOf: crypto.titleOf,
    previewOf: crypto.previewOf,
    DEFAULT_META: crypto.DEFAULT_META,
  },
  colors: {
    KNOT_COLORS: colors.KNOT_COLORS,
    cardColorClass: colors.cardColorClass,
  },
};

// For debugging and the e2e tests only: in production, page scripts can't reach the crypto
// helpers through `window` (the app imports them)
if (import.meta.env.DEV) {
  window.FMK = FMK;
  console.info("FMK initialized");
}

export { FMK };
