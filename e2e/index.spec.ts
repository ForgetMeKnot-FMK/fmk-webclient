import { card, editor, expect, longPress, newKnot, test } from "./fixtures";
import type { Page } from "@playwright/test";

const titles = (page: Page, section: number) =>
  page.locator("section").nth(section).locator(".card-title").allInnerTexts();

async function seed(page: Page, api: import("./mock-api").MockApi, names: string[]) {
  for (const n of names) await newKnot(page, api, `${n}\nbody of ${n}`);
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(names.length);
  api.reset();
}

test("14. index loads only attributes; opening fetches one knot", async ({ page, api }) => {
  for (const n of ["Alpha", "Beta"]) await newKnot(page, api, `${n}\nbody`);
  api.reset();
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(2);
  expect(api.summary()).toEqual(["GET /knot/attr"]);

  api.reset();
  await card(page, "Alpha").locator(".card-title").click();
  await expect(editor(page)).toContainText("Alpha");
  expect(api.summary().sort()).toEqual(["GET /knot/k1", "GET /knot/k1/attr"]);

  await page.goto("/editor/k2"); // direct link
  await expect(editor(page)).toContainText("Beta");
});

test("15. pins and colors persist and sort after reload", async ({ page, api }) => {
  await seed(page, api, ["Alpha", "Beta", "Gamma"]);
  await card(page, "Alpha").locator("button[title=Pin]").click();
  await card(page, "Beta").locator("[title=Color]").click();
  await card(page, "Beta").locator("button[title=warning]").click();
  await expect.poll(() => api.find("PUT", /\/attr$/).length).toBe(2);

  await page.reload();
  await expect.poll(() => titles(page, 0)).toEqual(["Alpha"]);
  await expect.poll(() => titles(page, 1)).toEqual(["Beta", "Gamma"]); // Beta was just edited (color)
  await expect(card(page, "Beta")).toHaveClass(/bg-warning/);
});

test("16. drag reorders pinned cards", async ({ page, api }) => {
  await seed(page, api, ["Alpha", "Beta", "Gamma"]);
  for (const n of ["Alpha", "Beta", "Gamma"]) await card(page, n).locator("button[title=Pin]").click();
  await expect.poll(() => titles(page, 0)).toEqual(["Gamma", "Beta", "Alpha"]);

  api.reset();
  await card(page, "Gamma").dragTo(card(page, "Alpha"), { targetPosition: { x: 250, y: 60 } });
  await expect.poll(() => titles(page, 0)).toEqual(["Beta", "Alpha", "Gamma"]);
  expect(api.summary()).toEqual(["PUT /knot/k3/attr"]);

  await page.reload();
  await expect.poll(() => titles(page, 0)).toEqual(["Beta", "Alpha", "Gamma"]);

  await card(page, "Beta").dragTo(card(page, "Beta"), { targetPosition: { x: 60, y: 40 } });
  await expect(page).toHaveURL(/\/knots$/); // releasing doesn't open it
  await card(page, "Beta").locator(".card-title").click();
  await expect(page).toHaveURL(/\/editor\/k2$/); // next click still works
});

test("17. hover prefetch, cached open, view transition, cached return", async ({ page, api }) => {
  await page.addInitScript(() => {
    (window as any).__vt = 0;
    const start = document.startViewTransition?.bind(document);
    if (start) document.startViewTransition = ((cb: any) => ((window as any).__vt++, start(cb))) as any;
  });
  await seed(page, api, ["Alpha", "Beta"]);

  await card(page, "Alpha").hover();
  await expect.poll(() => api.summary().sort()).toEqual(["GET /knot/k1", "GET /knot/k1/attr"]);

  api.reset();
  const vt = await page.evaluate(() => (window as any).__vt);
  await card(page, "Alpha").locator(".card-title").click();
  await expect(editor(page)).toContainText("Alpha");
  expect(api.summary()).toEqual([]); // opened from the prefetch cache
  expect(await page.evaluate(() => (window as any).__vt)).toBeGreaterThan(vt);

  await page.locator("button[title=Close]").click();
  await expect(page).toHaveURL(/\/knots$/);
  await expect(card(page, "Alpha")).toBeVisible();

  // A pin made on the index reaches the already-prefetched editor
  await card(page, "Alpha").locator("button[title=Pin]").click();
  await card(page, "Alpha").locator(".card-title").click();
  await expect(page.locator("button[title=Unpin]")).toBeVisible();
});

test("18. editor close button", async ({ page, api }) => {
  await seed(page, api, ["Alpha"]);
  await card(page, "Alpha").locator(".card-title").click();
  await editor(page).locator("p").last().click();
  await page.keyboard.type(" edited");
  api.reset();
  await page.locator("button[title=Close]").click();
  await expect(page).toHaveURL(/\/knots$/);
  expect(api.find("PUT", "/knot/k1")).toHaveLength(1); // saved on the way out

  await page.goto("/editor/k1"); // direct link: close goes to the index
  await page.locator("button[title=Close]").click();
  await expect(page).toHaveURL(/\/knots$/);
});

test("19. multi-select and bulk actions", async ({ page, api }) => {
  await seed(page, api, ["Alpha", "Beta", "Gamma", "Delta"]);
  const bar = page.locator(".navbar", { hasText: "selected" });

  await card(page, "Alpha").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await expect(bar).toContainText("1 selected");
  await expect(page).toHaveURL(/\/knots$/);
  await card(page, "Beta").locator(".card-title").click(); // plain click toggles while selecting
  await longPress(page, card(page, "Gamma").locator(".card-title"));
  await expect(bar).toContainText("3 selected");

  await bar.locator("button[title=Pin]").click();
  await expect(bar).toHaveCount(0);
  expect(await titles(page, 0)).toEqual(["Gamma", "Beta", "Alpha"]); // on-screen order kept

  await card(page, "Delta").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await card(page, "Delta").locator(".card-title").click();
  await expect(bar).toHaveCount(0); // deselecting all hides the bar

  await card(page, "Delta").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await card(page, "Alpha").locator(".card-title").click();
  await bar.locator("[title=Color]").click();
  await bar.locator("button[title=success]").click();
  await expect(card(page, "Delta")).toHaveClass(/bg-success/);
  await expect(card(page, "Alpha")).toHaveClass(/bg-success/);

  await card(page, "Gamma").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await bar.locator("button[title=Delete]").click();
  await page.locator("dialog .btn-error").click();
  await expect(card(page, "Gamma")).toHaveCount(0);
  expect(api.find("DELETE", "/knot/k3")).toHaveLength(1);

  await card(page, "Beta").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await card(page, "Beta").locator(".card-title").click();
  await expect(page).toHaveURL(/\/editor\/k2$/);
});

test("20. index header: fixed height, opaque while scrolling", async ({ page, api }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 420 });
  await seed(page, api, ["N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8"]);
  const header = page.locator("main .sticky").first(); // the index header, not the app navbar
  const h = (await header.boundingBox())!.height;
  const firstCardY = (await page.locator(".card").first().boundingBox())!.y;

  // Select the top card: clicking one further down would scroll the list and skew the positions
  await page.locator(".card").first().locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  expect((await header.boundingBox())!.height).toBe(h);
  expect((await page.locator(".card").first().boundingBox())!.y).toBe(firstCardY);
  await page.keyboard.press("Escape");

  await page.locator(".overflow-auto").first().evaluate((el) => (el.scrollTop = 300));
  const box = (await header.boundingBox())!;
  for (const [x, y] of [[10, box.y + 4], [640, box.y + box.height / 2], [1270, box.y + box.height - 3]]) {
    const hit = await page.evaluate(([px, py]) => !!document.elementFromPoint(px!, py!)?.closest("main .sticky"), [x, y]);
    expect(hit).toBe(true); // cards slide under, never over, the header
  }
});

test("24. editor changes made right before closing show on the index", async ({ page, api }) => {
  await page.goto("/knots");
  await page.getByRole("link", { name: "New knot" }).click();
  await editor(page).click();
  await page.keyboard.type("Fresh\nbody");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page).toHaveURL(/\/editor\/k1$/);

  // The index reads before the save lands, but its response arrives after the save's
  api.writeDelayMs = 300;
  api.indexDelayMs = 800;
  await page.locator("[title=Color]").click();
  await page.locator("button[title=warning]").click();
  await page.locator("button[title=Close]").click();
  await expect(page).toHaveURL(/\/knots$/);
  await page.waitForTimeout(2_000);
  await expect(card(page, "Fresh")).toHaveClass(/bg-warning/);
});
