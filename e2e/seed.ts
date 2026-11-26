import type { Page } from "@playwright/test";
import { clientMasterKey, expect, newKnot } from "./fixtures";
import type { MockApi } from "./mock-api";

export type Attrs = { title: string; color?: string; tags?: string[]; labels?: string[]; category?: string | null; preview?: string };

/* The user's labels and categories, as another device would have saved them */
export const REGISTRY = {
  knots: {
    labels: {
      l1: { name: "Work", color: "info" },
      l2: { name: "Home", color: null },
      l3: { name: "Urgent", color: "error" },
      l4: { name: "Ideas", color: null },
    },
    categories: {
      c1: { name: "Life", parentId: null, order: 0 },
      c2: { name: "Food", parentId: "c1", order: 0 },
      c3: { name: "Reading", parentId: null, order: 1 },
    },
  },
};

/* Knots made through the editor, then given tags, labels and categories directly in the mock */
export async function seed(page: Page, api: MockApi, knots: Attrs[]) {
  for (const k of knots) await newKnot(page, api, `${k.title}\nbody of ${k.title}`);
  api.masterKey = await clientMasterKey(page);
  api.userAttrs = {
    ...api.seal(REGISTRY, "user_attributes"),
    user_id: "u1",
    key_version: 1,
    revision: ++api.revision,
    updated_at: "",
  };
  knots.forEach((k, i) => {
    const id = `k${i + 1}`;
    const current = api.open(api.attrs.get(id)!, "knot_attributes") as object;
    api.attrs.set(id, {
      ...api.attrs.get(id),
      ...api.seal({ ...current, tags: [], labels: [], category: null, ...k }, "knot_attributes"),
      revision: ++api.revision,
    });
  });
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(knots.length);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined();
  api.reset();
}
