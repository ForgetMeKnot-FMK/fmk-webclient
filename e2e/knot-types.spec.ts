import type { Page } from "@playwright/test";
import { card, clientMasterKey, editor, expect, test } from "./fixtures";
import type { MockApi } from "./mock-api";
import { testImage } from "./test-images";

type Attrs = {
  title: string;
  preview: string;
  sortChecked: boolean;
  groupChecked: boolean;
  cover: { id: string; source: string; w: number; h: number } | null;
};
const attrs = async (page: Page, api: MockApi, id = "k1") => {
  api.masterKey = await clientMasterKey(page);
  return api.open(api.attrs.get(id)!, "knot_attributes") as Attrs;
};
const items = (page: Page) => editor(page).locator("li[data-checked]");

/* An item by its own text (its checkbox's label has it too) */
const item = (page: Page, text: string) =>
  items(page).filter({ has: page.locator("> div", { hasText: new RegExp(`^${text}$`) }) });
const tick = (page: Page, text: string) => item(page, text).locator("input[type=checkbox]").click();
const order = (page: Page) => items(page).locator("> div").allInnerTexts();
const fold = (page: Page) => editor(page).locator("[data-checked-fold]");

async function newChecklist(page: Page, ...names: string[]) {
  await page.goto("/knots");
  await page.locator("[data-new-knot-menu]").click();
  await page.getByRole("link", { name: "Checklist" }).click();
  await expect(items(page)).toHaveCount(1);
  await items(page).locator("> div").click();
  for (const [i, n] of names.entries()) {
    if (i) await page.keyboard.press("Enter");
    await page.keyboard.type(n);
  }
}

const options = async (page: Page) => {
  await page.getByTitle("Checklist options").click();
  return page.locator("[data-checklist-menu]");
};

test("119. Checklist starts a task list with both toggles on; untouched, it isn't saved", async ({ page, api }) => {
  await newChecklist(page);
  await page.goto("/knots");
  expect(api.find("POST", "/knot")).toHaveLength(0);

  await newChecklist(page, "Milk", "Eggs");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.attrs.size).toBe(1);
  const a = await attrs(page, api);
  expect([a.sortChecked, a.groupChecked]).toEqual([true, true]);
  const menu = await options(page);
  await expect(menu.getByRole("switch", { name: "Move checked items down" })).toHaveAttribute("aria-checked", "true");
});

test("120. 'Move checked items down': off in other knots; on, ticks move items", async ({ page, api }) => {
  /* A text knot with a task list: off, nothing moves */
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Plan\n[ ] a\nb\nc");
  await tick(page, "a");
  expect(await order(page)).toEqual(["a", "b", "c"]);

  /* On: lists are put in order at once, then each tick moves its item */
  const menu = await options(page);
  await menu.getByRole("switch", { name: "Move checked items down" }).click();
  expect(await order(page)).toEqual(["b", "c", "a"]);
  await tick(page, "b");

  /* To the top of the ticked ones */
  expect(await order(page)).toEqual(["c", "b", "a"]);
  await tick(page, "a");

  /* Unticked: the end of the unticked ones */
  expect(await order(page)).toEqual(["c", "a", "b"]);

  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (api.attrs.size ? (await attrs(page, api)).sortChecked : false)).toBe(true);
  await page.getByRole("tab", { name: /^Plain/ }).click();
  await expect(page.locator(".cm-content")).toContainText("- [ ] c- [ ] a- [x] b");
});

test("121. 'Group checked items' folds them (needs the first toggle); the fold is kept on this device", async ({ page, api }) => {
  await newChecklist(page, "Milk", "Eggs", "Tea");
  await tick(page, "Milk");
  await tick(page, "Tea");
  await expect(fold(page)).toHaveText("▾ 2 checked items");
  await fold(page).click();
  await expect(fold(page)).toHaveText("▸ 2 checked items");
  await expect(item(page, "Milk")).toBeHidden();
  await expect(item(page, "Eggs")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.attrs.size).toBe(1);

  /* Closed again after a reload (this device's fold) */
  await page.reload();
  await expect(fold(page)).toHaveText("▸ 2 checked items");

  /* Turning the first toggle off ends the grouping, and the second can't be turned on */
  await item(page, "Eggs").locator("> div").click();
  const menu = await options(page);
  await menu.getByRole("switch", { name: "Move checked items down" }).click();
  await expect(fold(page)).toHaveCount(0);
  await expect(item(page, "Milk")).toBeVisible();
  await expect(menu.getByRole("switch", { name: "Group checked items" })).toBeDisabled();
});

test("122. card previews list unticked items first, then '+ N checked items', whatever the toggles", async ({ page, api }) => {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Shopping\n[ ] Milk\nEggs\nTea");

  /* Toggles off: the item stays where it is */
  await tick(page, "Milk");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.attrs.size).toBe(1);
  await page.goto("/knots");
  const preview = card(page, "Shopping").locator(".knot-preview");
  await expect(preview).toContainText("Eggs");
  await expect(preview).toContainText("+ 1 checked item");
  await expect(preview).not.toContainText("Milk");
  expect((await preview.innerText()).indexOf("Eggs")).toBeLessThan((await preview.innerText()).indexOf("Tea"));
});

/* An image knot from the desktop menu, with these images */
async function imageKnot(page: Page, ...files: string[]) {
  await page.goto("/knots");
  await page.locator("[data-new-knot-menu]").click();
  await page.locator("[data-new-image]").first().setInputFiles(files.map(testImage));
  await expect(page).toHaveURL(/\/editor\?type=image/);
  await expect(editor(page).locator("img[data-blob]")).toHaveCount(files.length);
  await expect(editor(page).locator("img[data-blob]").first()).toHaveAttribute("src", /^blob:/);
}

const blobOrder = (page: Page) => editor(page).locator("img[data-blob]").evaluateAll((l) => l.map((i) => (i as HTMLElement).dataset.blob));

test("123. an image knot holds several images; the first one's thumbnail is the card's cover", async ({ page, api }) => {
  await imageKnot(page, "photo.jpg", "small.png");
  await page.keyboard.type("Trip");
  await page.keyboard.press("ControlOrMeta+s");
  const [first] = await blobOrder(page);
  await expect.poll(async () => (api.attrs.size ? (await attrs(page, api)).cover?.source : null)).toBe(first);
  const { cover } = await attrs(page, api);
  expect(cover!.w).toBe(480);
  expect(cover!.h).toBe(320);

  /* The thumbnail is a blob of its own, a WebP, and the knot lists it */
  await expect.poll(() => api.knotBlobs.get("k1")).toContain(cover!.id);
  const thumb = api.openBlob(cover!.id);
  expect(thumb.subarray(8, 12).toString()).toBe("WEBP");
  expect(thumb.length).toBeLessThan(80_000);

  await page.goto("/knots");
  const img = card(page, "Trip").locator("[data-cover] img");
  await expect(img).toHaveAttribute("src", /^blob:/);
  expect(await img.evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBe(480);
});

test("124. reordering images changes the cover; removing them all removes it", async ({ page, api }) => {
  await imageKnot(page, "photo.jpg", "small.png");
  await page.keyboard.type("Trip");
  await page.keyboard.press("ControlOrMeta+s");
  const [first, second] = await blobOrder(page);
  await expect.poll(async () => (api.attrs.size ? (await attrs(page, api)).cover?.source : null)).toBe(first);
  const oldThumb = (await attrs(page, api)).cover!.id;

  /* The second image up: it is the first now, and the cover follows */
  await editor(page).locator(`img[data-blob="${second}"]`).click();
  await page.locator("[data-image-menu]").getByTitle("Move up").click();
  expect(await blobOrder(page)).toEqual([second, first]);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await attrs(page, api)).cover?.source).toBe(second);
  await expect.poll(() => api.knotBlobs.get("k1")).not.toContain(oldThumb);

  /* 640 × 480 at 480 wide */
  expect((await attrs(page, api)).cover!.h).toBe(360);

  /* No images: no cover */
  for (let i = 0; i < 2; i++) {
    await editor(page).locator("img[data-blob]").first().click();
    await page.keyboard.press("Backspace");
  }
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await attrs(page, api)).cover).toBeNull();
  await page.goto("/knots");
  await expect(card(page, "Trip").locator("[data-cover]")).toHaveCount(0);
});

test("125. an SVG first image gets a WebP thumbnail too", async ({ page, api }) => {
  await imageKnot(page, "unsafe.svg");
  await page.keyboard.type("Drawing");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (api.attrs.size ? (await attrs(page, api)).cover : null)).not.toBeNull();
  const { cover } = await attrs(page, api);

  /* Smaller than a thumbnail: not enlarged */
  expect([cover!.w, cover!.h]).toEqual([200, 100]);
  expect(api.openBlob(cover!.id).subarray(8, 12).toString()).toBe("WEBP");
});

test("126. phones: the + button offers Text, Checklist and Image", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto("/knots");
  await page.locator("[title='New knot']").click();
  await expect(page.getByRole("button", { name: "Text" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Checklist" })).toBeVisible();
  await expect(page.locator("label", { hasText: "Image" }).filter({ visible: true })).toBeVisible();
  await page.getByRole("button", { name: "Checklist" }).click();
  await expect(page).toHaveURL(/\/editor\?type=checklist$/);
  await expect(items(page)).toHaveCount(1);
});

test("152. Paste as knot makes a new knot of the clipboard: text, a link or an image", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/knots");
  const copy = (text: string) => page.evaluate((t) => navigator.clipboard.writeText(t), text);
  const pasteDesktop = async () => {
    await page.locator("[data-new-knot-menu]").click();
    await page.getByRole("button", { name: "Paste as knot" }).click();
  };

  /* Text: the editor starts with it, and leaving saves it */
  await copy("Copied in another app\nwith a second line");
  await pasteDesktop();
  await expect(page).toHaveURL(/\/editor\?type=shared/);
  await expect(editor(page)).toContainText("Copied in another app");
  await page.getByTitle("Close").last().click();
  await expect.poll(() => api.find("POST", "/knot").length).toBe(1);

  /* A link alone: kept as a link */
  await copy("https://example.com/dal");
  await pasteDesktop();
  await expect(editor(page).locator("a[href='https://example.com/dal']")).toBeVisible();
  await page.getByTitle("Close").last().click();
  await expect.poll(() => api.find("POST", "/knot").length).toBe(2);

  /* An image: added like a picked one (encrypted, uploaded) */
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 40;
    canvas.height = 30;
    canvas.getContext("2d")!.fillRect(0, 0, 40, 30);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  });
  await pasteDesktop();
  await expect(editor(page).locator("img[data-blob]")).toHaveAttribute("src", /^blob:/);
  await page.getByTitle("Close").last().click();
  await expect.poll(() => api.blobs.size).toBeGreaterThan(0);

  /* Nothing to paste: a toast, and no knot */
  await copy("   ");
  await pasteDesktop();
  await expect(page.locator("[data-toast]")).toContainText("Nothing to paste");
  await expect(page).toHaveURL(/\/knots/);

  /* Phones: in the + button's menu */
  await page.setViewportSize({ width: 390, height: 760 });
  await copy("From the phone");
  await page.locator("[title='New knot']").click();
  await page.getByRole("button", { name: "Paste" }).click();
  await expect(editor(page)).toContainText("From the phone");
});
