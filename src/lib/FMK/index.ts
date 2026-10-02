import * as api from "./api";
import * as colors from "./colors";
import * as crypto from "./crypto";

// Every helper is importable from its module (e.g. "@/lib/FMK/crypto"),
// and also available on the FMK namespace / window.FMK
const FMK = {
  b64enc: crypto.b64enc,
  b64enc_urlsafe: crypto.b64enc_urlsafe,
  b64dec: crypto.b64dec,
  b64dec_urlsafe: crypto.b64dec_urlsafe,
  api: {
    BASE_URL: api.API_URL,
    KNOT_URL: api.KNOT_URL,
    req: api.apiRequest,
    get: api.apiGet,
    put: api.apiPut,
    delete: api.apiDelete,
  },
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

window.FMK = FMK;
console.info("FMK initialized");

export { FMK };
