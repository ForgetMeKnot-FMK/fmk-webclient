import { test as base, expect, type Page } from "@playwright/test";
import { MockApi } from "./mock-api";

export { expect };

/* Each test gets a fresh, empty mock API (even if it doesn't use `api`) */
export const test = base.extend<{ api: MockApi }>({
  api: [
    async ({ context }, use) => {
      const api = new MockApi();
      await api.install(context);
      await use(api);
    },
    { auto: true },
  ],
});

/* The master key the app keeps in localStorage (base64), as bytes */
export async function clientMasterKey(page: Page) {
  const b64 = await page.evaluate(() => localStorage.getItem("masterKey"));
  return new Uint8Array(Buffer.from(b64!, "base64"));
}

export const editor = (page: Page) => page.locator(".ProseMirror");
export const card = (page: Page, title: string) => page.locator(".card", { hasText: title }).first();

/* Makes a knot through the editor, and waits until it's saved */
export async function newKnot(page: Page, api: MockApi, text: string) {
  const before = api.find("POST", "/knot").length;
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("POST", "/knot").length).toBe(before + 1);
  await expect.poll(() => api.find("POST", /\/attr$/).length).toBe(before + 1);
}

/* Holds the mouse on an element without moving it (long press) */
export async function longPress(page: Page, selector: ReturnType<Page["locator"]>, ms = 650) {
  const box = (await selector.boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

/* Opens the Visualizer, and switches it to Markdown (tabs or the old toggle) */
export async function showMarkdownPreview(page: Page) {
  await page.getByRole("button", { name: "Preview" }).click();
  await page
    .getByRole("tab", { name: "Markdown" })
    .or(page.locator('label:has-text("Markdown") input[type=checkbox]'))
    .first()
    .click();
}

/* Logs out through the avatar menu (then Logout or Cancel in the confirmation) */
export async function logOut(page: Page, confirm = true) {
  await page.getByTitle("Account").click();
  await page.getByRole("button", { name: "Logout" }).first().click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name: confirm ? "Logout" : "Cancel" }).click();
}
