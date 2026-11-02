import * as api from "./api";
import * as colors from "./colors";
import * as crypto from "./crypto";

/**
 * FMK Core Utils
 *
 * Note: These helpers can also be imported from their modules (e.g. `@/lib/FMK/crypto"`)
 */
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

/**
 * For debugging and the e2e tests only, we expose the FMK object
 *
 * Note: We should not rely on `window.FMK` in any (non-test) source code
 */
if (import.meta.env.DEV) {
  window.FMK = FMK;
  console.info("FMK initialized");
}

export { FMK };
