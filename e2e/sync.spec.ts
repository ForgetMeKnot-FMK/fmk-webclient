import type { Page } from "@playwright/test";
import { card, clientMasterKey, expect, newKnot, test } from "./fixtures";
import type { MockApi } from "./mock-api";

async function openIndex(page: Page, api: MockApi, names: string[]) {
  for (const n of names) await newKnot(page, api, `${n}\nbody of ${n}`);
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(names.length);
  api.masterKey = await clientMasterKey(page);
  api.reset();
}

/* What another device's write looks like to the mock: one more revision, stamped on the row */
function otherDeviceSetsAttributes(api: MockApi, id: string, attrs: Record<string, unknown>) {
  api.attrs.set(id, {
    ...api.seal({ color: null, pinned: false, order: Date.now(), preview: "", ...attrs }, "knot_attributes"),
    owner_id: "u1",
    key_version: 1,
    revision: ++api.revision,
    updated_at: new Date().toISOString(),
  });
}

const focusTab = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

/* The app's user attributes store, read from inside the page */
async function addLabel(page: Page, id: string, name: string) {
  await page.evaluate(
    async ([id, name]) => {
      const path = "/src/stores/userAttributes.ts";
      type Labels = Record<string, { name: string; color: null }>;
      const mod = (await import(/* @vite-ignore */ path)) as {
        useUserAttributesStore: () => {
          update: (change: (d: { knots: { labels: Labels } }) => void) => Promise<void>;
        };
      };
      await mod.useUserAttributesStore().update((d) => {
        d.knots.labels[id!] = { name: name!, color: null };
      });
    },
    [id, name],
  );
}

test("43. focusing the tab pulls other devices' changes (/sync)", async ({ page, api }) => {
  await openIndex(page, api, ["Alpha", "Beta"]);

  /* Recolor */
  otherDeviceSetsAttributes(api, "k1", { title: "Alpha", color: "warning" });

  /* Delete */
  api.knots.delete("k2");
  api.attrs.delete("k2");
  api.deleted.set("k2", ++api.revision);

  /* New knot */
  api.knots.set("k3", { id: "k3", revision: ++api.revision });
  otherDeviceSetsAttributes(api, "k3", { title: "Gamma" });

  await focusTab(page);
  await expect(card(page, "Gamma")).toBeVisible();
  await expect(page.locator(".card", { hasText: "Beta" })).toHaveCount(0);
  await expect(card(page, "Alpha")).toHaveClass(/bg-warning/);
  expect(api.summary()).toEqual(["GET /sync"]);
});

test("44. own writes skip the pull, unless another device wrote in between", async ({ page, api }) => {
  await openIndex(page, api, ["Alpha"]);

  /* The answer is exactly one revision ahead: nothing else happened */
  await card(page, "Alpha").locator("[title=Color]").click();
  await card(page, "Alpha").locator("button[title=success]").click();
  await expect.poll(() => api.find("PUT", "/knot/k1/attr").length).toBe(1);
  await page.waitForTimeout(300);
  expect(api.find("GET", "/sync")).toHaveLength(0);

  /* Close the menu */
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  /* Another device wrote first: the answer skips a revision, so the app pulls */
  api.knots.set("k9", { id: "k9", revision: ++api.revision });
  otherDeviceSetsAttributes(api, "k9", { title: "Remote" });
  await card(page, "Alpha").locator("[title=Color]").click();
  await card(page, "Alpha").locator("button[title=info]").click();
  await expect(card(page, "Remote")).toBeVisible();
  expect(api.find("GET", "/sync")).toHaveLength(1);
});

test("45. user attributes: a save based on old data is merged and sent again", async ({ page, api }) => {
  await openIndex(page, api, []);
  const labels = () => Object.keys((api.open(api.userAttrs!, "user_attributes") as { knots: { labels: object } }).knots.labels);
  const otherDeviceAdds = (id: string) => {
    const current = api.userAttrs ? api.open(api.userAttrs, "user_attributes") : { knots: { labels: {}, categories: {} } };
    const next = current as { knots: { labels: Record<string, unknown> } };
    next.knots.labels[id] = { name: id, color: null };
    api.userAttrs = { ...api.seal(next, "user_attributes"), user_id: "u1", key_version: 1, revision: ++api.revision, updated_at: "" };
  };

  /* The row was created elsewhere after the index loaded: POST gets 409, then GET, then PUT */
  otherDeviceAdds("home");
  await addLabel(page, "work", "work");
  expect(labels().sort()).toEqual(["home", "work"]);

  /* And a GET /sync: the PUT skipped the other device's revision */
  expect(api.summary().filter((c) => c.endsWith("/user/attr"))).toEqual(["POST /user/attr", "GET /user/attr", "PUT /user/attr"]);

  /* Saved elsewhere again: the PUT's 409 has the newer row, and the change is applied to it */
  api.reset();
  otherDeviceAdds("play");
  await addLabel(page, "x", "x");
  expect(labels().sort()).toEqual(["home", "play", "work", "x"]);
  expect(api.summary().filter((c) => c.endsWith("/user/attr"))).toEqual(["PUT /user/attr", "PUT /user/attr"]);
});
