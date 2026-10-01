import { FMK } from "@/lib/FMK";
import sodium from "libsodium-wrappers-sumo";

// User-controlled attributes (UI comes later)
export type KnotMeta = {
  color: string | null;
  pinned: boolean;
  pinOrder: number | null;
};

// Client-only JSON, encrypted under the master key into knot_attributes.data
export type KnotAttributesData = KnotMeta & { title: string; preview: string };

export const DEFAULT_META: KnotMeta = { color: null, pinned: false, pinOrder: null };

// knot_attributes row as returned by the server ([]byte fields base64-encoded)
export type KnotAttributesRow = {
  knot_id: string;
  owner_id: string;
  data: string;
  data_iv: string;
  key_version: number;
  updated_at: string;
};

const lines = (md: string) => md.split("\n").filter((l) => l.trim());
// Title = first non-empty line, without heading markers
export const titleOf = (md: string) => (lines(md)[0] ?? "").replace(/^#+\s*/, "").slice(0, 200);
// Preview = the text after the title, for list cards
export const previewOf = (md: string) =>
  lines(md)
    .slice(1)
    .join("\n")
    .replace(/^#+\s*/, "")
    .slice(0, 300);

// XChaCha20-Poly1305 with a random nonce; `ad` binds the ciphertext to its field
export function seal(plain: string | Uint8Array, key: Uint8Array, ad: string) {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const data = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, nonce, key);
  return { data: FMK.b64enc(data), iv: FMK.b64enc(nonce) };
}

// Inverse of seal(); throws if the key, nonce, or `ad` don't match
export function open(data: string, iv: string, key: Uint8Array, ad: string) {
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    FMK.b64dec(data),
    ad,
    FMK.b64dec(iv),
    key,
  );
}

export function decryptAttributes(
  row: KnotAttributesRow,
  masterKey: Uint8Array,
): KnotAttributesData {
  return JSON.parse(sodium.to_string(open(row.data, row.data_iv, masterKey, "knot_attributes")));
}

export function unwrapKnotKey(
  knot: { wrapped_knot_key: string; wrapped_knot_key_iv: string },
  masterKey: Uint8Array,
) {
  return open(knot.wrapped_knot_key, knot.wrapped_knot_key_iv, masterKey, "knot_key");
}

export function decryptContent(
  knot: { encrypted_content: string; encrypted_content_iv: string },
  knotKey: Uint8Array,
) {
  return sodium.to_string(
    open(knot.encrypted_content, knot.encrypted_content_iv, knotKey, "content"),
  );
}
