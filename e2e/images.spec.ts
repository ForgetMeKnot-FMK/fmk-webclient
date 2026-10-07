import { readFileSync } from "node:fs";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { card, clientMasterKey, editor, expect, test } from "./fixtures";
import type { MockApi } from "./mock-api";
import { testImage } from "./test-images";

const cm = (page: Page) => page.locator(".cm-content");
const picker = (page: Page) => page.locator("[data-image-picker]");
const shown = (page: Page) => editor(page).locator("img[data-blob]");
const naturalWidth = (page: Page) =>
  shown(page).first().evaluate((i) => (i as HTMLImageElement).naturalWidth);

// A new knot with a title line, then an image from the toolbar's picker
async function knotWithImage(page: Page, title: string, file: string) {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type(`${title}\n`);
  await picker(page).setInputFiles(testImage(file));
  await expect(shown(page)).toHaveAttribute("src", /^blob:/);
}

// Saves now, and waits until the knot's write lists its images and its attributes are saved
async function save(page: Page, api: MockApi, knot = "k1") {
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.knotBlobs.get(knot)?.length ?? 0).toBeGreaterThan(0);
  await expect.poll(() => api.attrs.has(knot)).toBe(true);
}

// The images the editor shows, by blob id, in order (a knot's cover is another blob: not here)
const imageIds = (page: Page) =>
  shown(page).evaluateAll((l) => l.map((i) => (i as HTMLElement).dataset.blob!));

test("110. an image is resized, encrypted, uploaded before the knot that uses it, and shown", async ({ page, api }) => {
  await knotWithImage(page, "Trip", "photo.jpg");
  expect(await naturalWidth(page)).toBe(2048); // 3000 × 2000, resized
  await save(page, api);
  const [id] = await imageIds(page);
  expect(api.knotBlobs.get("k1")).toContain(id);

  // The server has only encrypted bytes; with the key they are a WebP
  expect(api.blobs.get(id!)!.data.includes("WEBP")).toBe(false);
  api.masterKey = await clientMasterKey(page);
  const plain = api.openBlob(id!);
  expect([plain.subarray(0, 4).toString(), plain.subarray(8, 12).toString()]).toEqual(["RIFF", "WEBP"]);

  // The upload went first
  const blobAt = api.calls.findIndex((c) => c.method === "PUT" && c.path === `/blob/${id}`);
  const knotAt = api.calls.findIndex((c) => /knot/.test(c.path) && (c.body?.blob_ids as string[] | undefined)?.includes(id!));
  expect(blobAt).toBeGreaterThanOrEqual(0);
  expect(blobAt).toBeLessThan(knotAt);

  // The Markdown keeps a short link: the blob's id and the size, no key
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await expect(cm(page)).toContainText(`fmk:img/${id}?w=2048&h=1365`);
});

async function otherDevice(browser: Browser, context: BrowserContext, api: MockApi) {
  const device = await browser.newContext({ storageState: await context.storageState() });
  await api.install(device);
  return device.newPage();
}

test("111. another device fetches the image and its key, and decrypts it", async ({ page, api, context, browser }) => {
  await knotWithImage(page, "Trip", "photo.jpg");
  await save(page, api);
  const [id] = await imageIds(page);
  const device = await otherDevice(browser, context, api);
  api.reset();
  await device.goto("/editor/k1");
  await expect(shown(device)).toHaveAttribute("src", /^blob:/);
  expect(await naturalWidth(device)).toBe(2048);
  expect(api.summary()).toEqual(expect.arrayContaining([`GET /blob/${id}`, `GET /blob/${id}/key`]));

  // Kept on that device: opening it again downloads nothing
  api.reset();
  await device.reload();
  await expect(shown(device)).toHaveAttribute("src", /^blob:/);
  expect(api.summary().filter((c) => c.includes("/blob"))).toEqual([]);
});

test("112. the same image added again is found by its tag, and not uploaded twice", async ({ page, api }) => {
  await knotWithImage(page, "First", "photo.jpg");
  await save(page, api);
  const [id] = await imageIds(page);
  expect(api.blobs.get(id!)!.tag).toBeTruthy();

  await knotWithImage(page, "Second", "photo.jpg");
  await save(page, api, "k2");
  expect(await imageIds(page)).toEqual([id]);
  expect(api.find("PUT", `/blob/${id}`)).toHaveLength(1); // uploaded once (covers are other blobs)
  expect(api.knotBlobs.get("k2")).toContain(id);
});

test("113. an image added offline shows at once, and uploads before the knot when back online", async ({ page, api, context }) => {
  await page.goto("/editor");
  await expect(editor(page)).toBeVisible();
  api.offline = true;
  await context.setOffline(true);
  await editor(page).click();
  await page.keyboard.type("Offline\n");
  await picker(page).setInputFiles(testImage("small.png"));
  await expect(shown(page)).toHaveAttribute("src", /^blob:/);
  expect(await naturalWidth(page)).toBe(640); // small enough: kept at its size
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Saved on this device")).toBeVisible();

  api.offline = false;
  await context.setOffline(false);
  const [id] = await imageIds(page);
  await expect.poll(() => api.knotBlobs.get("k1") ?? []).toContain(id);
  expect(api.blobs.get(id!)!.tag).toBeNull(); // no duplicate check offline
  const paths = api.calls.map((c) => `${c.method} ${c.path}`);
  expect(paths.indexOf(`PUT /blob/${id}`)).toBeLessThan(paths.indexOf("POST /knot"));
});

test("114. SVGs stay SVGs, cleaned of scripts; GIFs become WebP like other images", async ({ page, api }) => {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Pictures\n");
  await picker(page).setInputFiles(testImage("unsafe.svg"));
  await expect(shown(page)).toHaveAttribute("src", /^blob:/);
  expect(await naturalWidth(page)).toBe(200); // its own size, not resized
  await save(page, api);
  api.masterKey = await clientMasterKey(page);
  const [svgId] = await imageIds(page);
  const svg = api.openBlob(svgId!).toString();
  expect(svg).toMatch(/^<svg/);
  expect(svg).toContain("<rect");
  expect(svg).not.toContain("script");
  expect(svg).not.toContain("onload");
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await expect(cm(page)).toContainText(`fmk:img/${svgId}?w=200&h=100`);
  await page.getByRole("tab", { name: /^Rich/ }).click();

  await editor(page).locator("p").last().click();
  await picker(page).setInputFiles(testImage("anim.gif"));
  await expect(shown(page)).toHaveCount(2);
  const gifId = (await imageIds(page))[1]!;
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.blobs.has(gifId)).toBe(true);
  const gif = api.openBlob(gifId);
  expect([gif.subarray(0, 4).toString(), gif.subarray(8, 12).toString()]).toEqual(["RIFF", "WEBP"]);
});

test("115. dropping an image file on the editor adds it", async ({ page }) => {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Dropped\n");
  const png = readFileSync(testImage("small.png")).toString("base64");
  await editor(page).evaluate((el, b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "dropped.png", { type: "image/png" }));
    const box = el.getBoundingClientRect();
    el.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true, clientX: box.left + 10, clientY: box.bottom - 5 }));
  }, png);
  await expect(shown(page)).toHaveAttribute("src", /^blob:/);
});

test("116. cards show an image's alt text, not its link; removing it updates the knot's images", async ({ page, api }) => {
  await knotWithImage(page, "Trip", "photo.jpg");
  await save(page, api);
  await page.goto("/knots");
  await expect(card(page, "Trip")).toBeVisible();
  await expect(card(page, "Trip")).not.toContainText("fmk:img");

  await card(page, "Trip").locator(".card-title").click();
  await shown(page).click(); // selects the image
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.knotBlobs.get("k1")).toEqual([]);
});

test("117. an image's upload shows its progress over it, until the server has it", async ({ page, api }) => {
  api.writeDelayMs = 1500; // a slow server: the upload's answer takes a while
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Slow\n");
  await picker(page).setInputFiles(testImage("small.png"));
  const ring = editor(page).locator("[data-upload]");
  await expect(ring).toBeVisible();
  await expect(ring).toHaveAttribute("role", "progressbar");
  await expect(ring).toHaveAttribute("aria-valuenow", /^\d+$/);
  await expect(ring).toBeHidden({ timeout: 15_000 }); // uploaded
  expect(api.blobs.has((await imageIds(page))[0]!)).toBe(true);
});

test("118. a knot's images have a quota (count and size): over it, the image isn't added", async ({ page, api }) => {
  api.quota = { knot_count: 3, knot_bytes: 25 * 1024 * 1024 }; // 2 images and a cover
  await knotWithImage(page, "Full", "photo.jpg");
  await editor(page).locator("p").last().click();
  await picker(page).setInputFiles(testImage("small.png"));
  await expect(shown(page)).toHaveCount(2);
  await picker(page).setInputFiles(testImage("unsafe.svg"));
  await expect(page.locator("[data-toast]")).toContainText("A knot can have 2 images at most.");
  await expect(shown(page)).toHaveCount(2);
  await save(page, api);

  // Size: a quota smaller than the photo
  api.quota = { knot_count: 100, knot_bytes: 100 * 1024 };
  await page.goto("/editor");
  await page.reload(); // the quota is read once per page
  await editor(page).click();
  await page.keyboard.type("Small\n");
  await picker(page).setInputFiles(testImage("photo.jpg"));
  await expect(page.locator("[data-toast]").last()).toContainText("can't go over 100 KB");
  await expect(shown(page)).toHaveCount(0);

  // The Info dialog shows a knot's use
  api.quota = { knot_count: 3, knot_bytes: 25 * 1024 * 1024 };
  await page.goto("/knots");
  await page.reload();
  await card(page, "Full").hover();
  await card(page, "Full").getByTitle("More").click();
  await card(page, "Full").getByRole("button", { name: "Info" }).click();
  await expect(page.locator("[data-images]")).toContainText("2 of 2");
  await expect(page.locator("[data-images]")).toContainText("of 25 MB");
});
