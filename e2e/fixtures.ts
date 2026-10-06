import { test as base, expect, type Page } from "@playwright/test";
import { MockApi } from "./mock-api";

export { expect };

// Every test gets a fresh, empty mock backend (auto: installed even if a test doesn't use `api`)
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

// The master key the app keeps in localStorage (base64), as bytes
export async function clientMasterKey(page: Page) {
  const b64 = await page.evaluate(() => localStorage.getItem("masterKey"));
  return new Uint8Array(Buffer.from(b64!, "base64"));
}

export const editor = (page: Page) => page.locator(".ProseMirror");
export const card = (page: Page, title: string) => page.locator(".card", { hasText: title }).first();

// Create a knot through the editor and wait until it's saved
export async function newKnot(page: Page, api: MockApi, text: string) {
  const before = api.find("POST", "/knot").length;
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("POST", "/knot").length).toBe(before + 1);
  await expect.poll(() => api.find("POST", /\/attr$/).length).toBe(before + 1);
}

// Hold the mouse on an element without moving (long-press)
export async function longPress(page: Page, selector: ReturnType<Page["locator"]>, ms = 650) {
  const box = (await selector.boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

// Open the Visualizer and switch it to Markdown (works with the tabs or the old toggle)
export async function showMarkdownPreview(page: Page) {
  await page.getByRole("button", { name: "Preview" }).click();
  await page
    .getByRole("tab", { name: "Markdown" })
    .or(page.locator('label:has-text("Markdown") input[type=checkbox]'))
    .first()
    .click();
}

// Log out through the avatar menu: Logout, then the confirmation's Logout (or Cancel)
export async function logOut(page: Page, confirm = true) {
  await page.getByTitle("Account").click();
  await page.getByRole("button", { name: "Logout" }).first().click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name: confirm ? "Logout" : "Cancel" }).click();
}
