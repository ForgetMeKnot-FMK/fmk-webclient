import type { Locator, Page } from "@playwright/test";
import { card, editor, expect, newKnot, test } from "./fixtures";
import { seed } from "./seed";
import { testImage } from "./test-images";

/**
 * Nothing may stick out sideways: no page scroll, and every open menu fully on screen.
 * Retried for up to 5 s, since a menu may still be opening on a busy machine.
 */
async function fits(page: Page, what: string, menu?: Locator) {
  await expect(async () => {
    const vw = page.viewportSize()!.width;
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scroll, `${what}: page scrolls sideways`).toBeLessThanOrEqual(vw);
    if (menu) {
      const b = (await menu.boundingBox())!;
      expect(b.x, `${what}: menu cut off on the left`).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, `${what}: menu cut off on the right`).toBeLessThanOrEqual(vw);
    }
  }).toPass({ timeout: 5_000 });
}
const openMenu = (page: Page) => page.locator(".dropdown:focus-within .dropdown-content").first();

/* Dropdowns are focus-based: blurring closes the open one */
const closeMenus = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

for (const width of [320, 360, 412])
  test(`28. mobile ${width}px: no sideways overflow`, async ({ page, api }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 760 });
    await newKnot(page, api, "A fairly long knot title that goes on and on\nsome long body text to wrap");

    await page.goto("/knots");
    await fits(page, "index");

    /* Logged in, the app bar's links are in this menu */
    await page.getByTitle("Account").click();
    await fits(page, "account menu", openMenu(page));
    await closeMenus(page);
    await page.locator("[title=Theme]").click();
    await fits(page, "theme menu", openMenu(page));
    await closeMenus(page);

    /* Cards have no pin/color buttons on phones: selecting is the way */
    await card(page, "A fairly long").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
    await page.locator(".navbar", { hasText: "selected" }).locator("[title=Color]").click();
    await fits(page, "selection colors", openMenu(page));

    await page.goto("/editor/k1");
    await editor(page).locator("p").last().click();
    await page.keyboard.type(" edited");
    await page.keyboard.press("ControlOrMeta+s");

    /* Status shown: the header's widest state */
    await expect(page.getByText(/^Tied /)).toBeVisible();
    await fits(page, "editor");

    /* Every header control on screen (closed menus are skipped: they are transparent, but laid out) */
    const offscreen = await page.evaluate((vw) =>
      Array.from(document.querySelectorAll(".knot-vt .card-body > :first-child :is(button, [role=button], [role=tab])"))
        .filter((el) => !el.closest(".dropdown-content"))
        .filter((el) => { const b = el.getBoundingClientRect(); return b.left < 0 || b.right > vw; })
        .map((el) => el.getAttribute("title") ?? el.textContent), width);
    expect(offscreen).toEqual([]);
    await page.locator("[title=Color]").click();
    await fits(page, "editor colors", openMenu(page));
    await closeMenus(page);

    /* The table menu stays on screen */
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

    /* Never shifted sideways */
    expect(await page.locator(".knot-vt").evaluate((el) => el.scrollLeft)).toBe(0);
  });

test("33. phones: no index header; a floating + opens the new-knot menu", async ({ page, api }) => {
  await newKnot(page, api, "Alpha\nbody");
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto("/knots");
  await expect(card(page, "Alpha")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Knots" })).toHaveCount(0);
  await expect(page.locator("[data-new-knot-menu]")).toBeHidden();

  const text = page.getByRole("button", { name: "Text" });

  /* Closed menu: hidden from users and screen readers */
  await expect(text).toHaveCount(0);
  await page.locator("[title='New knot']").click();
  await expect(text).toBeVisible();
  await page.locator("[title='Close menu']").click();
  await expect(text).toHaveCount(0);

  /* Selecting: the selection bar comes back, the + goes away */
  await card(page, "Alpha").locator(".card-title").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.locator(".navbar", { hasText: "selected" })).toBeVisible();
  await expect(page.locator("[title='New knot']")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.locator("[title='New knot']").click();
  await text.click();
  await expect(page).toHaveURL(/\/editor$/);

  /* Desktop: header, no floating button */
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto("/knots");
  await expect(page.locator("[data-new-knot-menu]")).toBeVisible();
  await expect(page.locator("[title='New knot']")).toBeHidden();
});

/* Same behavior on any touch screen: the input decides, not the screen size */
for (const [device, viewport] of [
  ["phone", { width: 412, height: 860 }],
  ["tablet", { width: 1024, height: 1366 }],
] as const)
  test.describe(`39. touch (${device}): hold selects; moving on drags`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport });

    test("no link menu, select first (with a buzz), then drag ends the selection", async ({ page, api }) => {
      await page.addInitScript(() => {
        window.__buzzes = 0;
        navigator.vibrate = () => (window.__buzzes++, true);
      });
      for (const n of ["Alpha", "Beta", "Gamma"]) await newKnot(page, api, `${n}\nbody of ${n}`);
      await page.goto("/knots");
      await expect(page.locator(".card")).toHaveCount(3);
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined();
      const titles = () => page.locator(".card-title").allInnerTexts();
      await expect.poll(titles).toEqual(["Gamma", "Beta", "Alpha"]);

      /* Record whether the browser's own long-press menu would have opened */
      await page.evaluate(() => {
        window.__menus = 0;
        document.addEventListener("contextmenu", (e) => !e.defaultPrevented && window.__menus++);
      });

      /* Real touch events (with their pointer events), held without moving */
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: string, x = 0, y = 0) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      const center = async (title: string) => {
        const b = (await card(page, title).boundingBox())!;
        return [b.x + b.width / 2, b.y + b.height / 2] as const;
      };
      const bar = page.locator(".navbar", { hasText: "selected" });

      /* Hold: selects, nothing else (no menu, no drag, no navigation), cards stay put */
      const [gx, gy] = await center("Gamma");
      await touch("touchStart", gx, gy);
      await page.waitForTimeout(800);

      /* What Android sends while a finger holds a link (headless Chrome doesn't send it) */
      await card(page, "Gamma").locator("a").dispatchEvent("contextmenu");
      await touch("touchEnd");
      expect(await page.evaluate(() => window.__menus)).toBe(0);
      expect(await page.evaluate(() => window.__buzzes)).toBe(1);
      await expect(bar).toContainText("1 selected");

      /* The selection bar doesn't push the cards */
      expect(await center("Gamma")).toEqual([gx, gy]);
      await expect(page).toHaveURL(/\/knots$/);
      expect(api.summary()).not.toContain("PUT /knot/k3/attr");

      /* Tapping still toggles while selecting (the long press didn't eat the next tap) */
      await page.waitForTimeout(600);
      const [bx, by] = await center("Beta");
      await touch("touchStart", bx, by);
      await touch("touchEnd");
      await expect(bar).toContainText("2 selected");

      /* Taps don't buzz */
      expect(await page.evaluate(() => window.__buzzes)).toBe(1);

      /* Hold, then move: selects at first, then drags and ends the selection */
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

/**
 * The editor's card cuts off whatever sticks out of it, so a menu must be fully inside.
 * Retried for up to 5 s, since the menu may still be placed.
 */
async function inCard(page: Page, what: string, menu: Locator) {
  await expect(async () => {
    const [m, c] = await Promise.all([menu.boundingBox(), page.locator(".knot-vt").boundingBox()]);
    expect(m!.x, `${what}: cut off on the left`).toBeGreaterThanOrEqual(c!.x);
    expect(m!.x + m!.width, `${what}: cut off on the right`).toBeLessThanOrEqual(c!.x + c!.width + 0.5);
    expect(m!.y, `${what}: cut off at the top`).toBeGreaterThanOrEqual(c!.y);
    expect(m!.y + m!.height, `${what}: cut off at the bottom`).toBeLessThanOrEqual(c!.y + c!.height + 0.5);
  }).toPass({ timeout: 5_000 });
}

for (const width of [320, 1280])
  test(`129. ${width}px: the editor's menus stay inside the editor, and it never scrolls sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    const scrolled = () => page.locator(".knot-vt").evaluate((el) => el.scrollLeft);

    /* Checklist options, with the cursor at the editor's left edge */
    await page.goto("/editor?type=checklist");
    await editor(page).locator("li").first().click();
    expect(await scrolled()).toBe(0);
    await page.keyboard.type("Milk");
    await page.keyboard.press("Home");
    await page.getByTitle("Checklist options").click();
    const checklist = page.locator("[data-checklist-menu]");
    await expect(checklist.getByRole("switch")).toHaveCount(2);
    await inCard(page, "checklist options", checklist);

    /* Closes it */
    await page.keyboard.press("Escape");
    await expect(checklist.getByRole("switch")).toHaveCount(0);
    await page.getByTitle("Checklist options").click();
    const c = (await page.locator(".knot-vt").boundingBox())!;

    /* A press elsewhere closes it too */
    await page.mouse.click(c.x + c.width / 2, c.y + c.height - 40);
    await expect(checklist.getByRole("switch")).toHaveCount(0);

    /* The image menu, for an image taller than the room above it */
    await editor(page).locator("li").first().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");

    /* Out of the list */
    await page.keyboard.press("Enter");
    if (width < 640) await page.locator("[title='Show toolbar']").click();
    await page.locator("[data-image-picker]").setInputFiles(testImage("photo.jpg"));
    const img = editor(page).locator("img[data-blob]");
    await expect(img).toHaveAttribute("src", /^blob:/);
    await img.click();
    await inCard(page, "image menu", page.locator("[data-image-menu]"));

    /* The table menu */
    await page.keyboard.press("ArrowRight");
    await page.getByTitle("Insert table").click();
    await page.getByRole("button", { name: "Insert 3 × 3 table" }).click();
    await inCard(page, "table menu", page.locator("div.flex", { has: page.getByTitle("Add row below") }).last());
    expect(await scrolled()).toBe(0);
  });

test.describe("154. touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 900 } });

  test("154. a swipe over the + button's area (menu closed) scrolls the cards", async ({ page, api }) => {
    const long = Array.from({ length: 14 }, (_, i) => `- line ${i}`).join("\n");
    await seed(page, api, Array.from({ length: 12 }, (_, i) => ({ title: `Knot ${i}`, preview: i % 3 ? "short" : long })));
    const cdp = await page.context().newCDPSession(page);
    const scroller = page.locator(".drawer-content");

    /* Just above the + button: inside its (closed) menu's box */
    const plus = (await page.locator("[title='New knot']").boundingBox())!;
    const x = plus.x + plus.width / 2;
    const from = plus.y - 40;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
    for (let i = 1; i <= 10; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from - 35 * i }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);

    /**
     * The + button and its menu still take taps, once the list stops gliding.
     * A tap while it glides only stops it, as on a phone.
     */
    await expect.poll(async () => {
      const before = await scroller.evaluate((el) => el.scrollTop);
      await page.waitForTimeout(200);
      return (await scroller.evaluate((el) => el.scrollTop)) === before;
    }).toBe(true);
    await page.locator("[title='New knot']").tap();
    await expect(page.locator("[title='New knot'], [title='Close menu']")).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Checklist" }).tap();
    await expect(page).toHaveURL(/\/editor\?type=checklist/);
  });
});
