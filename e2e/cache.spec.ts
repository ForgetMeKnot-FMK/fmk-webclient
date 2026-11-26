import { card, expect, logOut, newKnot, test } from "./fixtures";

const loadIndexCache = (page: import("@playwright/test").Page) =>
  page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/lib/indexCache.ts" as string)) as {
      loadIndexCache: () => Promise<{ revision: number; knot_attributes: unknown[] } | null>;
    };
    return mod.loadIndexCache();
  });

test("59. the index is kept on the device: a reload shows it at once, then fetches only changes", async ({ page, api }) => {
  for (const n of ["Alpha", "Beta"]) await newKnot(page, api, `${n}\nbody`);
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(2);
  await expect.poll(async () => (await loadIndexCache(page))?.knot_attributes.length).toBe(2);

  /* Slow server: the kept cards show before it answers, and only changes are asked for */
  api.indexDelayMs = 4_000;
  const sync = page.waitForRequest(/\/sync\?since=/);
  await page.reload();
  await expect(card(page, "Alpha")).toBeVisible({ timeout: 2_000 });
  expect(new URL((await sync).url()).searchParams.get("since")).not.toBe("0");

  /* Logout forgets it */
  api.indexDelayMs = 0;
  await logOut(page);
  await expect.poll(() => loadIndexCache(page)).toBeNull();
});

test("60. a kept index that can't be decrypted (another account) is dropped: everything is loaded", async ({ page, api }) => {
  await newKnot(page, api, "Mine\nbody");
  await page.goto("/home");

  /* A copy encrypted under some other key */
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/lib/indexCache.ts" as string)) as {
      saveIndexCache: (res: unknown, full: boolean) => Promise<void>;
    };
    const junk = btoa("x".repeat(48));
    const row = { knot_id: "other", owner_id: "u2", data: junk, data_iv: btoa("y".repeat(24)), key_version: 1, revision: 99, updated_at: new Date().toISOString() };
    await mod.saveIndexCache({ revision: 99, knot_attributes: [row], deleted: [], user_attributes: null }, true);
  });
  const sync = page.waitForRequest(/\/sync\?since=/);
  await page.goto("/knots");
  expect(new URL((await sync).url()).searchParams.get("since")).toBe("0");
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(card(page, "Mine")).toBeVisible();
});
