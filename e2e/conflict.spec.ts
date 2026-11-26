import type { Browser, BrowserContext, Page } from "@playwright/test";
import { card, editor, expect, newKnot, test } from "./fixtures";
import type { MockApi } from "./mock-api";

/* Another device: its own browser context (tabs, storage, locks), on the same account and mock API */
async function otherDevice(browser: Browser, context: BrowserContext, api: MockApi) {
  const device = await browser.newContext({ storageState: await context.storageState() });
  await api.install(device);
  return device.newPage();
}

/* Types at the end of the knot, and saves now */
async function edit(page: Page, text: string) {
  await editor(page).locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
  await page.keyboard.press("ControlOrMeta+s");
}

const banner = (page: Page) => page.locator("[data-conflict]");
const locked = (page: Page) => page.locator("[data-locked]");

test("104. a knot open in two tabs: the second is read-only until 'Edit here instead'", async ({ page, api, context }) => {
  await newKnot(page, api, "Shared\nbody");
  await page.goto("/editor/k1");
  await expect(editor(page)).toContainText("body");

  const tab = await context.newPage();
  await tab.goto("/editor/k1");
  await expect(locked(tab)).toContainText("open in another tab");
  await expect(editor(tab)).toHaveAttribute("contenteditable", "false");

  /* The first tab has an edit not saved yet: taking over saves it first, and shows it here */
  await editor(page).locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" first-tab");
  await tab.getByRole("button", { name: "Edit here instead" }).click();
  await expect(locked(page)).toContainText("Now being edited in another tab");
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
  await expect(editor(tab)).toContainText("first-tab");
  await expect(locked(tab)).toHaveCount(0);
  await expect(editor(tab)).toHaveAttribute("contenteditable", "true");
});

test("105. closing the tab that edits frees the knot for the other one", async ({ page, api, context }) => {
  await newKnot(page, api, "Shared\nbody");
  await page.goto("/editor/k1");
  const tab = await context.newPage();
  await tab.goto("/editor/k1");
  await expect(locked(tab)).toBeVisible();
  await page.close();
  await tab.reload();
  await expect(editor(tab)).toContainText("body");
  await expect(locked(tab)).toHaveCount(0);
});

test.describe("106. another device saved first: the editor asks what to keep", () => {
  async function setUp(page: Page, api: MockApi, context: BrowserContext, browser: Browser) {
    await newKnot(page, api, "Shared\nbody");
    await page.goto("/editor/k1");
    await expect(editor(page)).toContainText("body");
    const device = await otherDevice(browser, context, api);
    await device.goto("/editor/k1");
    await edit(device, " theirs");
    await expect.poll(() => api.find("PUT", "/knot/k1").length).toBe(1);
    await edit(page, " mine");
    await expect(banner(page)).toBeVisible();
    await expect(page.getByText("Not saved, tangled with another device")).toBeVisible();
    return device;
  }

  test("Load theirs", async ({ page, api, context, browser }) => {
    await setUp(page, api, context, browser);
    await banner(page).getByRole("button", { name: "Load theirs" }).click();
    await expect(editor(page)).toContainText("theirs");
    await expect(editor(page)).not.toContainText("mine");
    await expect(banner(page)).toHaveCount(0);
  });

  test("Keep mine", async ({ page, api, context, browser }) => {
    const device = await setUp(page, api, context, browser);
    await banner(page).getByRole("button", { name: "Keep mine" }).click();
    await expect(banner(page)).toHaveCount(0);

    /* Theirs, refused, mine */
    await expect.poll(() => api.find("PUT", "/knot/k1").length).toBe(3);
    await device.reload();
    await expect(editor(device)).toContainText("mine");
    await expect(editor(device)).not.toContainText("theirs");
  });

  test("Keep both", async ({ page, api, context, browser }) => {
    await setUp(page, api, context, browser);
    await banner(page).getByRole("button", { name: "Keep both" }).click();
    await expect(page).not.toHaveURL(/\/editor\/k1$/);
    await expect(editor(page).locator("p").first()).toHaveText("Shared [COPY]");
    await expect(editor(page)).toContainText("mine");
    await page.goto("/knots");
    await page.locator(".card-title", { hasText: /^Shared$/ }).click();
    await expect(editor(page)).toContainText("theirs");
  });
});

test("107. a sync that brings another device's save: opened at once, or asked when there are edits", async ({ page, api, context, browser }) => {
  await newKnot(page, api, "Shared\nbody");
  await page.goto("/knots");
  await card(page, "Shared").locator(".card-title").click();
  await expect(editor(page)).toContainText("body");
  const device = await otherDevice(browser, context, api);
  await device.goto("/editor/k1");
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));

  /* No edits here: the new version just opens */
  await edit(device, " one");
  await expect.poll(() => api.find("PUT", "/knot/k1").length).toBe(1);
  await focus();
  await expect(editor(page)).toContainText("one");
  await expect(banner(page)).toHaveCount(0);

  /* Edits here: asked first */
  await edit(device, " two");
  await expect.poll(() => api.find("PUT", "/knot/k1").length).toBe(2);
  await editor(page).locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" here");
  await focus();
  await expect(banner(page)).toBeVisible();
});

test("108. an offline edit overtaken by another device is kept as a copy", async ({ page, api, context, browser }) => {
  await newKnot(page, api, "Shared\nbody");
  await page.goto("/editor/k1");
  await expect(editor(page)).toContainText("body");
  const device = await otherDevice(browser, context, api);

  /* The other device saves while this one still has the old version open */
  await device.goto("/editor/k1");
  await edit(device, " theirs");
  await expect.poll(() => api.find("PUT", "/knot/k1").length).toBe(1);

  /* Then this device edits offline: the edit waits, based on the old version */
  api.offline = true;
  await context.setOffline(true);
  await edit(page, " offline");
  await expect(page.getByText("Tied on this device, will sync")).toBeVisible();

  api.offline = false;

  /* The outbox sends the edit: it's refused, and kept as a copy */
  await context.setOffline(false);
  await expect(page.locator("[data-toast]")).toContainText("kept as a copy");

  /* This editor opens the copy */
  await expect(editor(page).locator("p").first()).toHaveText("Shared [COPY]");
  await expect(editor(page)).toContainText("offline");
  await page.goto("/knots");
  await page.locator(".card-title", { hasText: /^Shared$/ }).click();
  await expect(editor(page)).toContainText("theirs");
});

test("109. a color changed on the index shows in the editor of another tab, and the other way", async ({ page, api, context }) => {
  await newKnot(page, api, "Shared\nbody");

  /* Closes the editor there, so the other tab can edit */
  await page.goto("/knots");
  const editorTab = await context.newPage();

  /* Opened by its URL: no sync on this page yet */
  await editorTab.goto("/editor/k1");
  await expect(editor(editorTab)).toContainText("body");
  const focus = (p: Page) => p.evaluate(() => window.dispatchEvent(new Event("focus")));
  const editorCard = editorTab.locator(".knot-vt.card").first();

  /* Index → editor */
  await card(page, "Shared").hover();
  await card(page, "Shared").getByTitle("Color").click();
  await card(page, "Shared").getByTitle("warning").click();
  await expect.poll(() => api.find("PUT", "/knot/k1/attr").length).toBe(1);
  await focus(editorTab);
  await expect(editorCard).toHaveClass(/bg-warning/);

  /* Editor → index. Editing the text then doesn't bring the old color back */
  await editorTab.getByTitle("Color").click();
  await editorTab.getByTitle("info").click();
  await editor(editorTab).locator("p").last().click();
  await editorTab.keyboard.type(" more");
  await editorTab.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("PUT", "/knot/k1/attr").length).toBe(2);
  await focus(page);
  await expect(card(page, "Shared")).toHaveClass(/bg-info/);
});
