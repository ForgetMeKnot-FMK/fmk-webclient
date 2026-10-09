import { readFileSync, writeFileSync } from "node:fs";
import type { BrowserContext, Page } from "@playwright/test";
import { card, clientMasterKey, editor, expect, logOut, newKnot, test } from "./fixtures";
import { TEST_USER, type MockApi } from "./mock-api";
import { testImage } from "./test-images";

// The installable app, against the production build (`vite preview`, the "pwa" project): the
// service worker is off in the dev server. Each test logs in itself (another origin than the
// shared login's)

// Log in through the form, with "Remember me" (as an installed app does)
async function logIn(page: Page) {
  await page.fill("#username", TEST_USER.username);
  await page.fill("#password", TEST_USER.password);
  await page.getByLabel("Remember me").check();
  await page.locator("form button[type=submit]").click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
}

// The service worker is installed and controls the page. It controls pages loaded after it
// is installed, so the page loads again
async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

/**
 * Shares to the app as Android's share menu does: a multipart form posted to /share (the
 * manifest's share target), here submitted from the page.
 *
 * @param {Page} page A page the service worker controls
 * @param {object} share The title, text, link and image files (paths) to share
 * @returns {Promise<void>} Resolves once the app shows the share
 */
async function share(page: Page, s: { title?: string; text?: string; url?: string; images?: string[] }) {
  const images = (s.images ?? []).map((p) => ({ name: p.split("/").pop()!, b64: readFileSync(p).toString("base64") }));
  await page.evaluate(
    ({ title, text, url, images }) => {
      const form = document.createElement("form");
      form.method = "post";
      form.enctype = "multipart/form-data";
      form.action = "/share";
      for (const [name, value] of Object.entries({ title, text, url })) {
        const input = document.createElement("input");
        input.name = name;
        input.value = value ?? "";
        form.append(input);
      }
      const files = new DataTransfer();
      for (const i of images) {
        const bytes = Uint8Array.from(atob(i.b64), (c) => c.charCodeAt(0));
        files.items.add(new File([bytes], i.name, { type: "image/png" }));
      }
      const input = document.createElement("input");
      input.type = "file";
      input.name = "images";
      input.multiple = true;
      input.files = files.files;
      form.append(input);
      document.body.append(form);
      form.submit();
    },
    { ...s, images },
  );
  await expect(page).toHaveURL(/\/(share|login)/);
}

// The network goes down: requests fail, and the browser knows it is offline
async function setOffline(context: BrowserContext, api: MockApi, offline: boolean) {
  api.offline = offline;
  await context.setOffline(offline);
}

test("135. the app can be installed: a manifest with icons and a share target, and a service worker", async ({ page }) => {
  await page.goto("/home");
  const href = await page.locator("link[rel=manifest]").getAttribute("href");
  const manifest = await (await page.request.get(href!)).json();
  expect(manifest).toMatchObject({
    name: "ForgetMeKnot",
    short_name: "FMK",
    start_url: "/knots",
    display: "standalone",
    theme_color: "#e1e6d9",
    share_target: { action: "/share", method: "POST", enctype: "multipart/form-data" },
  });
  expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
  for (const icon of manifest.icons) expect((await page.request.get(`/${icon.src}`)).ok()).toBe(true);
  expect((await page.request.get("/apple-touch-icon-180x180.png")).ok()).toBe(true);
  await controlled(page);
});

test("136. offline, the installed app starts, shows the kept knots, and sends a knot written offline", async ({ page, api, context }) => {
  await page.goto("/login");
  await logIn(page);
  await controlled(page);
  await newKnot(page, api, "Kept\nbody");
  await page.goto("/knots");
  await expect(card(page, "Kept")).toBeVisible();

  // Knots' contents aren't kept on the device (only the index): a new knot is written instead
  await setOffline(context, api, true);
  await page.reload(); // from the service worker's cache
  await expect(card(page, "Kept")).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "Editor" }).click();
  await editor(page).click();
  await page.keyboard.type("Written offline\nbody");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Tied on this device, will sync")).toBeVisible();

  await setOffline(context, api, false);
  await expect.poll(() => api.find("POST", "/knot").length).toBe(2);
});

test("137. a new version is offered; Reload saves the open knot first, then switches", async ({ page, api }) => {
  await page.goto("/login");
  await logIn(page);
  await controlled(page);
  await newKnot(page, api, "Update\nbody");

  // A new build: the service worker's file changes. `vite preview` reads the file on each
  // request (Playwright can't route the service worker's own update request), and the tests of
  // this file run one at a time
  const file = "dist/sw.js";
  const original = readFileSync(file, "utf8");
  try {
    writeFileSync(file, `${original}\n// a new version`);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());
    const toast = page.locator("[data-update]");
    await expect(toast).toContainText("A new version is ready");

    await editor(page).locator("p").last().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" before update");
    api.reset();
    const reloaded = page.waitForEvent("load");
    await toast.getByRole("button", { name: "Reload" }).click();
    await reloaded;
    expect(api.find("PUT", "/knot/k1")).toHaveLength(1);
    await expect(editor(page)).toContainText("before update");
    await expect(toast).toHaveCount(0);
  } finally {
    writeFileSync(file, original);
  }
});

test("138. a share opens Edit or Quick save; both make a knot of the text, the link and the image", async ({ page, api }) => {
  await page.goto("/login");
  await logIn(page);
  await controlled(page);

  // Edit: the editor starts with the image, then the text; leaving saves it
  await share(page, { title: "Dal", text: "Try this one", url: "https://example.com/dal", images: [testImage("small.png")] });
  const view = page.locator("[data-share]");
  await expect(view).toContainText("Try this one");
  await expect(view).toContainText("1 image");
  await view.getByRole("button", { name: "Edit" }).click();
  await expect(editor(page).locator("img[data-blob]")).toHaveAttribute("src", /^blob:/);
  await expect(editor(page)).toContainText("Try this one");
  await page.getByTitle("Close").last().click();
  await expect.poll(() => api.find("POST", "/knot").length).toBe(1);
  await expect(card(page, "Dal")).toBeVisible();
  expect(api.blobs.size).toBeGreaterThan(0);

  // Quick save: made without opening it, with its cover
  await share(page, { text: "Read later https://example.com/a", url: "https://example.com/a", images: [testImage("small.png")] });
  await view.getByRole("button", { name: "Quick save" }).click();
  await expect(page).toHaveURL(/\/knots$/);
  await expect(page.locator("[data-toast]")).toContainText("Tied to your knots");
  await expect(card(page, "Read later").locator("[data-cover] img")).toHaveAttribute("src", /^blob:/);
  api.masterKey = await clientMasterKey(page);
  const attrs = api.open(api.attrs.get("k2")!, "knot_attributes") as { title: string };
  expect(attrs.title).toBe("Read later https://example.com/a"); // the link isn't added twice

  // Nothing waits any more
  await page.goto("/share");
  await expect(view).toContainText("Nothing was shared");
});

test.describe("logged out", () => {
  test("139. a share waits for the login; logout deletes one not used", async ({ page }) => {
    await page.goto("/login");
    await controlled(page);
    await share(page, { title: "Waiting", text: "for the login" });
    await expect(page).toHaveURL(/\/login\?redirect=%2Fshare|\/login\?redirect=\/share/);
    await logIn(page);
    await expect(page.locator("[data-share]")).toContainText("for the login");

    await logOut(page);
    await logIn(page);
    await page.goto("/share");
    await expect(page.locator("[data-share]")).toContainText("Nothing was shared");
  });

  test("140. installed, Remember me is ticked; offline, the login page says it can't log in", async ({ page, context }) => {
    // As the installed app runs (`display-mode: standalone`)
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q: string) =>
        q.includes("display-mode: standalone") ? ({ matches: true } as MediaQueryList) : real(q);
    });
    await page.goto("/login");
    await expect(page.getByLabel("Remember me")).toBeChecked();
    await controlled(page);
    await context.setOffline(true);
    await page.reload(); // from the cache
    await expect(page.locator("[data-login-offline]")).toContainText("You're offline");
  });
});
