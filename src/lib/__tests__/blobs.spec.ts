import {
  blobSha256,
  decryptBlob,
  dedupTag,
  encryptBlob,
  encryptedBlobSize,
  unwrapBlobKey,
  wrapBlobKey,
} from "@/lib/FMK/blobs";
import sodium from "libsodium-wrappers-sumo";
import { beforeAll, describe, expect, it } from "vitest";

beforeAll(async () => {
  await sodium.ready;
});

const bytes = (n: number) => sodium.randombytes_buf(n);

describe("encryptBlob / decryptBlob", () => {
  it.each([0, 1, 65536, 65537, 200_000])("round-trips %d bytes", (n) => {
    const plain = bytes(n);
    const { key, data } = encryptBlob(plain);
    expect(data.length).toBe(24 + n + Math.max(1, Math.ceil(n / 65536)) * 17);
    expect(encryptedBlobSize(n)).toBe(data.length);
    expect(decryptBlob(data, key)).toEqual(plain);
  });

  it("uses a new key each time", () => {
    const plain = bytes(100);
    expect(encryptBlob(plain).data).not.toEqual(encryptBlob(plain).data);
  });

  it("refuses a wrong key, a changed byte, and a cut blob", () => {
    const { key, data } = encryptBlob(bytes(150_000));
    expect(() =>
      decryptBlob(data, sodium.crypto_secretstream_xchacha20poly1305_keygen()),
    ).toThrow();
    const changed = data.slice();
    changed[100]! ^= 1;
    expect(() => decryptBlob(changed, key)).toThrow();
    // Without its last chunk (cut where a chunk ends): no final mark
    expect(() => decryptBlob(data.subarray(0, 24 + 2 * (65536 + 17)), key)).toThrow();
  });
});

describe("blob keys", () => {
  it("wrap with the master key, and open only with it", () => {
    const master = bytes(32);
    const key = bytes(32);
    const { data, iv } = wrapBlobKey(key, master);
    expect(unwrapBlobKey(data, iv, master)).toEqual(key);
    expect(() => unwrapBlobKey(data, iv, bytes(32))).toThrow();
  });
});

describe("dedupTag", () => {
  it("is the same for the same file and account, and differs across accounts", () => {
    const file = bytes(5000);
    const a = bytes(32);
    expect(dedupTag(file, a)).toBe(dedupTag(file.slice(), a));
    expect(dedupTag(file, a)).not.toBe(dedupTag(file, bytes(32)));
    expect(dedupTag(file, a)).not.toBe(dedupTag(bytes(5000), a));
  });

  it("is 32 bytes, and isn't the file's plain SHA-256", () => {
    const file = bytes(64);
    const tag = dedupTag(file, bytes(32));
    expect(sodium.from_base64(tag, sodium.base64_variants.ORIGINAL)).toHaveLength(32);
    expect(tag).not.toBe(blobSha256(file));
  });
});
