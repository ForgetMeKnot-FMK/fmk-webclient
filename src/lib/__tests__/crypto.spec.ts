import {
  decryptAttributes,
  decryptUserAttributes,
  encryptUserAttributes,
  markTitle,
  open,
  previewOf,
  seal,
  titleOf,
  wipe,
  type KnotAttributesRow,
  type UserAttributesRow,
} from "@/lib/FMK/crypto";
import sodium from "libsodium-wrappers-sumo";
import { beforeAll, describe, expect, it } from "vitest";

let key: Uint8Array;
beforeAll(async () => {
  await sodium.ready;
  key = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
});

// An attributes row as the server sends it, sealed under `key`
const attributesRow = (data: object): KnotAttributesRow => {
  const sealed = seal(JSON.stringify(data), key, "knot_attributes");
  return {
    knot_id: "k1",
    owner_id: "u1",
    data: sealed.data,
    data_iv: sealed.iv,
    key_version: 1,
    revision: 1,
    updated_at: "2026-10-01T10:00:00Z",
  };
};

describe("seal / open", () => {
  it("opens what it sealed, with the same key and label", () => {
    const { data, iv } = seal("hello", key, "content");
    expect(sodium.to_string(open(data, iv, key, "content"))).toBe("hello");
  });

  it("uses a new nonce each time", () => {
    expect(seal("same", key, "content").iv).not.toBe(seal("same", key, "content").iv);
  });

  it("refuses another field's label, or another key", () => {
    const { data, iv } = seal("hello", key, "title");
    expect(() => open(data, iv, key, "content")).toThrow();
    const other = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
    expect(() => open(data, iv, other, "title")).toThrow();
  });
});

describe("decryptAttributes", () => {
  it("fills in what older rows lack", () => {
    const a = decryptAttributes(attributesRow({ color: "info", pinned: true, title: "T" }), key);
    expect(a).toMatchObject({ color: "info", pinned: true, title: "T", tags: [], labels: [] });
    expect(a.category).toBeNull();
    expect(a.preview).toBe("");
  });

  it("reads the old pinOrder as order, else the last edit time", () => {
    expect(decryptAttributes(attributesRow({ pinOrder: 42 }), key).order).toBe(42);
    expect(decryptAttributes(attributesRow({}), key).order).toBe(Date.parse("2026-10-01T10:00:00Z"));
    expect(decryptAttributes(attributesRow({ order: 7, pinOrder: 42 }), key).order).toBe(7);
  });
});

describe("user attributes", () => {
  const row = (body: { data: string; data_iv: string }): UserAttributesRow => ({
    ...body,
    user_id: "u1",
    key_version: 1,
    revision: 1,
    updated_at: "",
  });

  it("round-trips, with the theme", () => {
    const data = {
      knots: { labels: { l1: { name: "Work", color: null } }, categories: {} },
      theme: "dracula",
    };
    expect(decryptUserAttributes(row(encryptUserAttributes(data, key)), key)).toEqual(data);
  });

  it("gives older rows empty registries and no theme", () => {
    const sealed = seal(JSON.stringify({}), key, "user_attributes");
    expect(decryptUserAttributes(row({ data: sealed.data, data_iv: sealed.iv }), key)).toEqual({
      knots: { labels: {}, categories: {} },
      theme: null,
    });
  });
});

describe("wipe", () => {
  it("zeros every secret, and skips empty ones", () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([4]);
    wipe(a, null, undefined, b);
    expect([...a, ...b]).toEqual([0, 0, 0, 0]);
  });
});

describe("titleOf", () => {
  it.each([
    ["# Groceries\n\n- Eggs", "Groceries"],
    ["> **Big** ==news==\n\nmore", "Big news"],
    ["- [x] done task", "done task"],
    ["[a link](https://x.y) and `code`", "a link and code"],
    ["++under++ and $x^2$", "under and x^2"],
    [":::details\nSummary\n:::", "Summary"],
    ["```\ncode only\n```\n\nAfter", "After"],
    ["Costs $5 and $6", "Costs $5 and $6"],
    ["\n\n", ""],
  ])("%j gives %j", (md, title) => {
    expect(titleOf(md)).toBe(title);
  });

  it("keeps at most 200 characters", () => {
    expect(titleOf("x".repeat(300))).toHaveLength(200);
  });
});

describe("previewOf", () => {
  it("is the lines after the first, without blank ones", () => {
    expect(previewOf("# Groceries\n\n- Eggs\n- Milk")).toBe("- Eggs\n- Milk");
  });

  it("keeps at most 300 characters", () => {
    expect(previewOf(`title\n${"y".repeat(400)}`)).toHaveLength(300);
  });
});

describe("markTitle", () => {
  it.each([
    ["# Groceries\n\n- Eggs", "# Groceries [COPY]\n\n- Eggs"],
    ["Plain line\nmore", "Plain line [COPY]\nmore"],
    ["```\ncode\n```\n\nAfter  ", "```\ncode\n```\n\nAfter [COPY]"],
    ["\n\n- [ ] task", "\n\n- [ ] task [COPY]"],
    ["", "[COPY]"],
    ["```\nonly code\n```", "[COPY]\n\n```\nonly code\n```"],
  ])("%j gives %j", (md, marked) => {
    expect(markTitle(md, " [COPY]")).toBe(marked);
  });

  it("puts the mark in the title", () => {
    expect(titleOf(markTitle("> **Big** news\n\nmore", " [COPY]"))).toBe("Big news [COPY]");
  });
});
