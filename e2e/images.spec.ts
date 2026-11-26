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

/* A new knot with a title line, then an image from the toolbar's picker */
async function knotWithImage(page: Page, title: string, file: string) {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type(`${title}\n`);
  await picker(page).setInputFiles(testImage(file));
  await expect(shown(page)).toHaveAttribute("src", /^blob:/);
}

/* Saves now, then waits until the knot's images and attributes are saved */
async function save(page: Page, api: MockApi, knot = "k1") {
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.knotBlobs.get(knot)?.length ?? 0).toBeGreaterThan(0);
  await expect.poll(() => api.attrs.has(knot)).toBe(true);
}

/* The images the editor shows, by blob id, in order (not the cover) */
const imageIds = (page: Page) =>
  shown(page).evaluateAll((l) => l.map((i) => (i as HTMLElement).dataset.blob!));

test("110. an image is resized, encrypted, uploaded before the knot that uses it, and shown", async ({ page, api }) => {
  await knotWithImage(page, "Trip", "photo.jpg");

  /* 3000 × 2000, resized */
  expect(await naturalWidth(page)).toBe(2048);
  await save(page, api);
  const [id] = await imageIds(page);
  expect(api.knotBlobs.get("k1")).toContain(id);

  /* The server has only encrypted bytes. With the key, they are a WebP */
  expect(api.blobs.get(id!)!.data.includes("WEBP")).toBe(false);
  api.masterKey = await clientMasterKey(page);
  const plain = api.openBlob(id!);
  expect([plain.subarray(0, 4).toString(), plain.subarray(8, 12).toString()]).toEqual(["RIFF", "WEBP"]);

  /* The upload went first */
  const blobAt = api.calls.findIndex((c) => c.method === "PUT" && c.path === `/blob/${id}`);
  const knotAt = api.calls.findIndex((c) => /knot/.test(c.path) && (c.body?.blob_ids as string[] | undefined)?.includes(id!));
  expect(blobAt).toBeGreaterThanOrEqual(0);
  expect(blobAt).toBeLessThan(knotAt);

  /* The Markdown keeps a short link: the blob's id and the size, no key */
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

  /* Kept on that device: opening it again downloads nothing */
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

  /* Uploaded once (covers are other blobs) */
  expect(api.find("PUT", `/blob/${id}`)).toHaveLength(1);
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

  /* Small enough: kept at its size */
  expect(await naturalWidth(page)).toBe(640);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Tied on this device, will sync")).toBeVisible();

  api.offline = false;
  await context.setOffline(false);
  const [id] = await imageIds(page);
  await expect.poll(() => api.knotBlobs.get("k1") ?? []).toContain(id);

  /* Kept, so a later copy finds it */
  expect(api.blobs.get(id!)!.tag).toBeTruthy();
  const paths = api.calls.map((c) => `${c.method} ${c.path}`);
  expect(paths.indexOf(`PUT /blob/${id}`)).toBeLessThan(paths.indexOf("POST /knot"));
});

/* Opens the editor, then goes offline before typing a title line */
async function offlineKnot(page: Page, api: MockApi, context: BrowserContext, title: string) {
  await page.goto("/editor");
  await expect(editor(page)).toBeVisible();
  api.offline = true;
  await context.setOffline(true);
  await editor(page).click();
  await page.keyboard.type(`${title}\n`);
}

async function backOnline(api: MockApi, context: BrowserContext) {
  api.offline = false;
  await context.setOffline(false);
}

test("157. an image added offline keeps its tag, so the same image added later online reuses it", async ({ page, api, context }) => {
  await offlineKnot(page, api, context, "Offline");
  await picker(page).setInputFiles(testImage("small.png"));
  await expect(shown(page)).toHaveAttribute("src", /^blob:/);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Tied on this device, will sync")).toBeVisible();
  const [id] = await imageIds(page);
  await backOnline(api, context);
  await expect.poll(() => api.knotBlobs.get("k1") ?? []).toContain(id);
  expect(api.blobs.get(id!)!.tag).toBeTruthy();

  await knotWithImage(page, "Online", "small.png");
  await save(page, api, "k2");
  expect(await imageIds(page)).toEqual([id]);
  expect(api.find("PUT", `/blob/${id}`)).toHaveLength(1);
});

test("158. the same image added twice offline: the second upload's tag is taken, so it is sent again without it", async ({ page, api, context }) => {
  await offlineKnot(page, api, context, "Twice");
  await picker(page).setInputFiles(testImage("small.png"));
  await expect(shown(page)).toHaveCount(1);
  await picker(page).setInputFiles(testImage("small.png"));
  await expect(shown(page)).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Tied on this device, will sync")).toBeVisible();
  const [first, second] = await imageIds(page);

  /* No duplicate check offline: two blobs */
  expect(first).not.toBe(second);

  await backOnline(api, context);
  await expect.poll(() => api.knotBlobs.get("k1") ?? []).toEqual(expect.arrayContaining([first, second]));
  expect(api.blobs.get(first!)!.tag).toBeTruthy();
  expect(api.blobs.get(second!)!.tag).toBeNull();

  /* 409 with the tag, then 201 without */
  expect(api.find("PUT", `/blob/${second}`)).toHaveLength(2);
});

test("114. SVGs stay SVGs, cleaned of scripts; GIFs become WebP like other images", async ({ page, api }) => {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Pictures\n");
  await picker(page).setInputFiles(testImage("unsafe.svg"));
  await expect(shown(page)).toHaveAttribute("src", /^blob:/);

  /* Its own size, not resized */
  expect(await naturalWidth(page)).toBe(200);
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

  /* Selects the image */
  await shown(page).click();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.knotBlobs.get("k1")).toEqual([]);
});

test("117. an image's upload shows its progress over it, until the server has it", async ({ page, api }) => {
  /* A slow server: the upload's answer takes a while */
  api.writeDelayMs = 1500;
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Slow\n");
  await picker(page).setInputFiles(testImage("small.png"));
  const ring = editor(page).locator("[data-upload]");
  await expect(ring).toBeVisible();
  await expect(ring).toHaveAttribute("role", "progressbar");
  await expect(ring).toHaveAttribute("aria-valuenow", /^\d+$/);

  /* Uploaded */
  await expect(ring).toBeHidden({ timeout: 15_000 });
  expect(api.blobs.has((await imageIds(page))[0]!)).toBe(true);
});

test("118. a knot's images have a quota (count and size): over it, the image isn't added", async ({ page, api }) => {
  /* 2 images and a cover */
  api.quota = { knot_count: 3, knot_bytes: 25 * 1024 * 1024 };
  await knotWithImage(page, "Full", "photo.jpg");
  await editor(page).locator("p").last().click();
  await picker(page).setInputFiles(testImage("small.png"));
  await expect(shown(page)).toHaveCount(2);
  await picker(page).setInputFiles(testImage("unsafe.svg"));
  await expect(page.locator("[data-toast]")).toContainText("A knot can have 2 images at most.");
  await expect(shown(page)).toHaveCount(2);
  await save(page, api);

  /* Size: a quota smaller than the photo */
  api.quota = { knot_count: 100, knot_bytes: 100 * 1024 };
  await page.goto("/editor");

  /* The quota is read once per page */
  await page.reload();
  await editor(page).click();
  await page.keyboard.type("Small\n");
  await picker(page).setInputFiles(testImage("photo.jpg"));
  await expect(page.locator("[data-toast]").last()).toContainText("can't go over 100 KB");
  await expect(shown(page)).toHaveCount(0);

  /* The Info dialog shows a knot's use */
  api.quota = { knot_count: 3, knot_bytes: 25 * 1024 * 1024 };
  await page.goto("/knots");
  await page.reload();
  await card(page, "Full").hover();
  await card(page, "Full").getByTitle("More").click();
  await card(page, "Full").getByRole("button", { name: "Info" }).click();
  await expect(page.locator("[data-images]")).toContainText("2 of 2");
  await expect(page.locator("[data-images]")).toContainText("of 25 MB");
});

test("127. images resize by grips on their edges; the width is kept in the link, and Original size undoes it", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 800 });

  /* 2048 × 1365 */
  await knotWithImage(page, "Big", "photo.jpg");
  const img = shown(page).first();
  const box = async () => (await img.boundingBox())!;

  /* Not resized: its own shape, at most 60% of the screen's height and the editor's width */
  const before = await box();
  expect(before.height).toBeLessThanOrEqual(800 * 0.6 + 1);
  expect(before.width / before.height).toBeCloseTo(2048 / 1365, 1);

  /* Dragging the right grip in: smaller, same shape, with the width shown while dragging */
  await img.click();
  const handle = editor(page).locator("[data-resize-handle=right]");
  await expect(handle).toBeVisible();
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x - 200, h.y + 50, { steps: 8 });
  await expect(editor(page).locator("[data-node=image] .badge")).toHaveText(/^\d+ px$/);
  await page.mouse.up();
  const after = await box();
  expect(after.width).toBeLessThan(before.width - 150);
  expect(after.width / after.height).toBeCloseTo(before.width / before.height, 1);

  /* Saved as plain Markdown: the link with its width as a fragment */
  await save(page, api);
  const [id] = await imageIds(page);
  const width = Math.round(after.width);
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await expect(cm(page)).toContainText(new RegExp(`fmk:img/${id}\\?w=2048&h=1365#width=${width - 1}|${width}|${width + 1}`));

  /* A reload shows it at that width */
  await page.reload();
  await page.getByRole("tab", { name: /^Rich/ }).click();
  await expect(img).toHaveAttribute("src", /^blob:/);
  expect(Math.abs((await box()).width - after.width)).toBeLessThan(2);

  /* Original size: back to how it showed before */
  await img.click();
  await page.locator("[data-image-menu]").getByTitle("Original size").click();
  expect(Math.abs((await box()).width - before.width)).toBeLessThan(2);
  await expect(page.locator("[data-image-menu]").getByTitle("Original size")).toBeDisabled();
});

test.describe("128. touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 860 } });

  test("dragging an image's grip with a finger resizes it, and the width is kept", async ({ page, api }) => {
    await knotWithImage(page, "Touch", "photo.jpg");
    const img = shown(page).first();
    await img.tap();
    const handle = editor(page).locator("[data-resize-handle=left]");
    await expect(handle).toBeVisible();
    const before = (await img.boundingBox())!;
    const h = (await handle.boundingBox())!;
    const [x, y] = [h.x + h.width / 2, h.y + h.height / 2];
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, tx = x, ty = y) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: tx, y: ty }] });
    await touch("touchStart");
    for (let i = 1; i <= 6; i++) await touch("touchMove", x + i * 20, y + i * 10);
    await touch("touchEnd");
    const after = (await img.boundingBox())!;
    expect(after.width).toBeLessThan(before.width - 80);

    /* Lifting the finger ends the resize (no mouse event needed): a later swipe doesn't resize */
    await expect(editor(page).locator("[data-resize-state]").first()).toHaveAttribute("data-resize-state", "false");
    await touch("touchStart", 300, 750);
    for (let i = 1; i <= 6; i++) await touch("touchMove", 300 + i * 15, 750 - i * 20);
    await touch("touchEnd");
    expect(Math.abs((await img.boundingBox())!.width - after.width)).toBeLessThan(1);

    /* Committed: saved with the knot (a resize that never ended would not be) */
    await save(page, api);
    await page.getByRole("tab", { name: /^Plain/ }).click();
    await expect(cm(page)).toContainText("#width=");
  });
});

test("132. YouTube embeds resize like images: full width until resized, then the width is kept", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Film\n");
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await cm(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText('\n:::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ"} :::\n');
  await page.getByRole("tab", { name: /^Rich/ }).click();
  const embed = editor(page).locator("[data-node=youtube]");
  const frame = embed.locator("iframe");
  await expect(frame).toHaveCount(1);

  /* Untouched: as wide as the editor, 16:9, and the Markdown stays short */
  const full = (await frame.boundingBox())!;
  const editorWidth = (await editor(page).boundingBox())!.width;
  expect(full.width).toBeGreaterThan(editorWidth - 40);
  expect(full.width / full.height).toBeCloseTo(16 / 9, 1);

  /* The right grip (shown on hover) makes it smaller, still 16:9 */
  await embed.hover();
  const grip = embed.locator("[data-resize-handle=right]");
  await expect(grip).toBeVisible();
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();

  /* Over the player: it must not catch the drag */
  await page.mouse.move(g.x - 400, g.y, { steps: 8 });
  await page.mouse.up();
  const small = (await frame.boundingBox())!;
  expect(small.width).toBeLessThan(full.width - 350);
  expect(small.width / small.height).toBeCloseTo(16 / 9, 1);

  /* Kept in the Markdown, and shown at that width after a reload */
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.attrs.has("k1")).toBe(true);
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await expect(cm(page)).toContainText(`:::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ" width="${Math.round(small.width)}"} :::`);
  await page.goto("/editor/k1");
  await page.getByRole("tab", { name: /^Rich/ }).click();
  expect(Math.abs((await frame.boundingBox())!.width - small.width)).toBeLessThan(2);
});

test("147. a YouTube embed's link can be changed from its menu, which sits just above the video", async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Film\n");
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await cm(page).click();
  await page.keyboard.press("ControlOrMeta+End");

  /* Narrower than the editor: the menu must follow the video, not the editor's middle */
  await page.keyboard.insertText('\n:::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ" width="400"} :::\n');
  await page.getByRole("tab", { name: /^Rich/ }).click();
  const embed = editor(page).locator("[data-node=youtube]");
  const menu = page.locator("[data-youtube-menu]");
  const edit = menu.getByTitle("Edit link");
  const link = menu.getByLabel("YouTube link");
  const change = menu.getByTitle("Change the video");

  /* The first click selects the embed (not the player): a small Edit link button shows */
  await expect(menu).toHaveCount(0);
  await embed.locator("[data-youtube-cover]").click();
  await expect(edit).toBeVisible();
  await expect(link).toHaveCount(0);

  /* The player takes clicks now */
  await expect(embed.locator("[data-youtube-cover]")).toBeHidden();

  /* Clicking a line of text right after: the menu goes, and doesn't come back on that line */
  await editor(page).getByText("Film").click();
  await expect(menu).toBeHidden();
  await page.waitForTimeout(300);
  await expect(menu).toBeHidden();
  await embed.locator("[data-youtube-cover]").click();
  await expect(edit).toBeVisible();

  /* Just above the video, centered on it */
  await expect(async () => {
    const [m, v] = await Promise.all([menu.boundingBox(), embed.locator("[data-media-box]").boundingBox()]);
    expect(Math.abs(m!.x + m!.width / 2 - (v!.x + v!.width / 2))).toBeLessThan(2);
    expect(m!.y + m!.height).toBeLessThanOrEqual(v!.y);
    expect(v!.y - (m!.y + m!.height)).toBeLessThan(12);
  }).toPass({ timeout: 5_000 });

  /* The field opens with the link. A non-YouTube link can't be applied. Escape closes it */
  await edit.click();
  await expect(link).toBeFocused();
  await expect(link).toHaveValue("https://www.youtube.com/watch?v=aqz-KE-bpKQ");

  /* Nothing changed yet */
  await expect(change).toBeDisabled();
  await link.fill("https://example.com/video");
  await expect(change).toBeDisabled();
  await link.press("Escape");
  await expect(link).toHaveCount(0);
  await expect(edit).toBeVisible();

  /* Another video: the player shows it, and the knot saves the new link */
  await edit.click();
  await expect(link).toHaveValue("https://www.youtube.com/watch?v=aqz-KE-bpKQ");
  await link.fill("https://www.youtube.com/watch?v=eRsGyueVLvQ");
  await link.press("Enter");
  await expect(embed.locator("iframe")).toHaveAttribute("src", /eRsGyueVLvQ/);
  await expect(link).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+s");
  api.masterKey = await clientMasterKey(page);
  await expect.poll(() => api.find("POST", "/knot").length).toBe(1);
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await expect(cm(page)).toContainText('src="https://www.youtube.com/watch?v=eRsGyueVLvQ"');
});

test("150. a YouTube Short shows upright (9:16), at most 60% of the screen's height tall", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Shorts\n");
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await cm(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(
    '\n:::youtube {src="https://www.youtube.com/shorts/aqz-KE-bpKQ"} :::\n\n:::youtube {src="https://www.youtube.com/watch?v=aqz-KE-bpKQ"} :::\n',
  );
  await page.getByRole("tab", { name: /^Rich/ }).click();
  const [short, video] = [0, 1].map((i) => editor(page).locator("[data-node=youtube] [data-media-box]").nth(i));
  await expect(short!.locator("iframe")).toHaveAttribute("src", /embed\/aqz-KE-bpKQ/);
  const s = (await short!.boundingBox())!;
  expect(s.height / s.width).toBeCloseTo(16 / 9, 1);
  expect(s.height).toBeLessThanOrEqual(900 * 0.6 + 1);

  /* An ordinary video stays 16:9, across the editor */
  const v = (await video!.boundingBox())!;
  expect(v.width / v.height).toBeCloseTo(16 / 9, 1);
  expect(v.width).toBeGreaterThan(s.width * 2);
});

test("151. the image menu sits just above the image, centered on it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/editor");
  await editor(page).click();

  /* Narrower than the editor */
  await page.locator("[data-image-picker]").setInputFiles(testImage("small.png"));
  const img = editor(page).locator("img[data-blob]");
  await expect(img).toHaveAttribute("src", /^blob:/);
  await img.click();
  const menu = page.locator("[data-image-menu]");
  await expect(menu).toBeVisible();
  await expect(async () => {
    const [m, b] = await Promise.all([menu.boundingBox(), editor(page).locator("[data-media-box]").boundingBox()]);
    expect(Math.abs(m!.x + m!.width / 2 - (b!.x + b!.width / 2))).toBeLessThan(2);
    expect(m!.y + m!.height).toBeLessThanOrEqual(b!.y);
  }).toPass({ timeout: 5_000 });
});
