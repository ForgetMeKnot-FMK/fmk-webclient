import type { Locator, Page } from "@playwright/test";
import { card, editor, expect, newKnot, test } from "./fixtures";

// Nothing may stick out sideways: no page scroll, and every open menu fully on screen
async function fits(page: Page, what: string, menu?: Locator) {
  await page.waitForTimeout(200);
  const vw = page.viewportSize()!.width;
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scroll, `${what}: page scrolls sideways`).toBeLessThanOrEqual(vw);
  if (menu) {
    const b = (await menu.boundingBox())!;
    expect(b.x, `${what}: menu cut off on the left`).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width, `${what}: menu cut off on the right`).toBeLessThanOrEqual(vw);
  }
}
const openMenu = (page: Page) => page.locator(".dropdown:focus-within .dropdown-content").first();
// Dropdowns are focus-based: blurring closes the open one
const closeMenus = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

for (const width of [320, 360, 412])
  test(`28. mobile ${width}px: no sideways overflow`, async ({ page, api }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 760 });
    await newKnot(page, api, "A fairly long knot title that goes on and on\nsome long body text to wrap");

    await page.goto("/knots");
    await fits(page, "index");
    await page.getByTitle("Account").click(); // logged in, the app bar's links are in this menu
    await fits(page, "account menu", openMenu(page));
    await closeMenus(page);
    await page.locator("[title=Theme]").click();
    await fits(page, "theme menu", openMenu(page));
    await closeMenus(page);
    // (cards have no pin/color buttons on phones: selecting is the way)
    await card(page, "A fairly long").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
    await page.locator(".navbar", { hasText: "selected" }).locator("[title=Color]").click();
    await fits(page, "selection colors", openMenu(page));

    await page.goto("/editor/k1");
    await editor(page).locator("p").last().click();
    await page.keyboard.type(" edited");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByText(/Edited/)).toBeVisible(); // status shown: the header's widest state
    await fits(page, "editor");
    // Every header control on screen (closed menus are transparent but still laid out: skip them)
    const offscreen = await page.evaluate((vw) =>
      Array.from(document.querySelectorAll(".knot-vt .card-body > :first-child :is(button, [role=button], [role=tab])"))
        .filter((el) => !el.closest(".dropdown-content"))
        .filter((el) => { const b = el.getBoundingClientRect(); return b.left < 0 || b.right > vw; })
        .map((el) => el.getAttribute("title") ?? el.textContent), width);
    expect(offscreen).toEqual([]);
    await page.locator("[title=Color]").click();
    await fits(page, "editor colors", openMenu(page));
    await closeMenus(page);

    // The table menu stays on screen
    await page.locator("[title='Show toolbar']").click();
    await editor(page).locator("p").last().click();
    await page.getByTitle("Insert table").click();
    await fits(page, "table sizes", page.locator("details.dropdown .dropdown-content"));
    await page.getByRole("button", { name: "Insert 3 × 3 table" }).click();
    const tableMenu = page.locator("div", { has: page.getByTitle("Add row below") }).last();
    await expect(tableMenu).toBeVisible();
    await fits(page, "table menu", tableMenu);

    await page.getByRole("button", { name: "Preview" }).click();
    await fits(page, "preview");
    await page.getByRole("tab", { name: /^Plain/ }).click();
    await fits(page, "plain");
    expect(await page.locator(".knot-vt").evaluate((el) => el.scrollLeft)).toBe(0); // never shifted sideways
  });

test("33. phones: no index header; a floating + opens the new-knot menu", async ({ page, api }) => {
  await newKnot(page, api, "Alpha\nbody");
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto("/knots");
  await expect(card(page, "Alpha")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Knots" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "New knot" })).toBeHidden();

  const text = page.getByRole("button", { name: "Text" });
  await expect(text).toHaveCount(0); // closed menu: hidden from users and screen readers
  await page.locator("[title='New knot']").click();
  await expect(text).toBeVisible();
  await page.locator("[title='Close menu']").click();
  await expect(text).toHaveCount(0);

  // Selecting: the selection bar comes back, the + goes away
  await card(page, "Alpha").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.locator(".navbar", { hasText: "selected" })).toBeVisible();
  await expect(page.locator("[title='New knot']")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.locator("[title='New knot']").click();
  await text.click();
  await expect(page).toHaveURL(/\/editor$/);

  await page.setViewportSize({ width: 1000, height: 700 }); // desktop: header, no floating button
  await page.goto("/knots");
  await expect(page.getByRole("link", { name: "New knot" })).toBeVisible();
  await expect(page.locator("[title='New knot']:not(a)")).toBeHidden();
});

// Same behavior on any touch screen: the input decides, not the screen size
for (const [device, viewport] of [
  ["phone", { width: 412, height: 860 }],
  ["tablet", { width: 1024, height: 1366 }],
] as const)
  test.describe(`39. touch (${device}): hold selects; moving on drags`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport });

    test("no link menu, select first (with a buzz), then drag ends the selection", async ({ page, api }) => {
      await page.addInitScript(() => {
        (window as any).__buzzes = 0;
        navigator.vibrate = () => ((window as any).__buzzes++, true);
      });
      for (const n of ["Alpha", "Beta", "Gamma"]) await newKnot(page, api, `${n}\nbody of ${n}`);
      await page.goto("/knots");
      await expect(page.locator(".card")).toHaveCount(3);
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined();
      const titles = () => page.locator(".card-title").allInnerTexts();
      await expect.poll(titles).toEqual(["Gamma", "Beta", "Alpha"]);
      // Record whether the browser's own long-press menu would have opened
      await page.evaluate(() => {
        (window as any).__menus = 0;
        document.addEventListener("contextmenu", (e) => !e.defaultPrevented && (window as any).__menus++);
      });

      // Real touch events (with their pointer events), held without moving
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: string, x = 0, y = 0) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      const center = async (title: string) => {
        const b = (await card(page, title).boundingBox())!;
        return [b.x + b.width / 2, b.y + b.height / 2] as const;
      };
      const bar = page.locator(".navbar", { hasText: "selected" });

      // Hold: selects, nothing else (no menu, no drag, no navigation), cards stay put
      const [gx, gy] = await center("Gamma");
      await touch("touchStart", gx, gy);
      await page.waitForTimeout(800);
      // What Android sends while a finger holds a link (headless Chrome doesn't send it by itself)
      await card(page, "Gamma").locator("a").dispatchEvent("contextmenu");
      await touch("touchEnd");
      expect(await page.evaluate(() => (window as any).__menus)).toBe(0);
      expect(await page.evaluate(() => (window as any).__buzzes)).toBe(1);
      await expect(bar).toContainText("1 selected");
      expect(await center("Gamma")).toEqual([gx, gy]); // the selection bar doesn't push the cards
      await expect(page).toHaveURL(/\/knots$/);
      expect(api.summary()).not.toContain("PUT /knot/k3/attr");

      // Tapping still toggles while selecting (the long press didn't eat the next tap)
      await page.waitForTimeout(600);
      const [bx, by] = await center("Beta");
      await touch("touchStart", bx, by);
      await touch("touchEnd");
      await expect(bar).toContainText("2 selected");
      expect(await page.evaluate(() => (window as any).__buzzes)).toBe(1); // taps don't buzz

      // Hold, then move: selects at first, then drags and ends the selection
      api.reset();
      const [ax, ay] = await center("Alpha");
      await touch("touchStart", gx, gy);
      await page.waitForTimeout(700);
      for (let i = 1; i <= 15; i++) {
        await touch("touchMove", gx + ((ax - gx) * i) / 15, gy + ((ay - gy) * i) / 15 + 20);
        await page.waitForTimeout(30);
      }
      await expect(bar).toHaveCount(0);
      await touch("touchEnd");
      await expect.poll(titles).not.toEqual(["Gamma", "Beta", "Alpha"]);
      await expect.poll(() => api.find("PUT", "/knot/k3/attr").length).toBe(1);
      await expect(page).toHaveURL(/\/knots$/);
    });
  });
