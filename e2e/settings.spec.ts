import type { Page } from "@playwright/test";
import { card, expect, logOut, newKnot, test } from "./fixtures";
import { loadEnv } from "vite";
import { MockApi, TEST_USER } from "./mock-api";

/* The default theme, as the dev server reads it (.env and its variants) */
const DEFAULT_THEME = loadEnv("development", process.cwd()).VITE_DEFAULT_THEME!;

test("80. the avatar menu opens Settings: the profile and the account's sessions", async ({ page, api }) => {
  await page.goto("/knots");
  const avatar = page.getByTitle("Account");

  /* Test User's initials */
  await expect(avatar).toHaveText("TU");
  await avatar.click();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);

  await expect(page.locator("[data-profile-name]")).toHaveText("Test User");
  await expect(page.getByText(`@${TEST_USER.username}`)).toBeVisible();
  await expect(page.locator(".stat", { hasText: "Knots" })).toContainText("0");

  const rows = page.locator("[data-session]");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Chrome on Linux");
  await expect(rows.first()).toContainText("This device");

  /* Not this one */
  await expect(rows.first().getByRole("button", { name: "Log out" })).toHaveCount(0);

  /* Log out the other device: it asks first (Cancel keeps it), then the session ends on the server */
  await rows.nth(1).getByRole("button", { name: "Log out" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("Log out Firefox on Android?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(rows).toHaveCount(2);
  expect(api.find("DELETE", "/sessions/s-phone")).toHaveLength(0);
  await rows.nth(1).getByRole("button", { name: "Log out" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Log out" }).click();
  await expect(rows).toHaveCount(1);
  expect(api.find("DELETE", "/sessions/s-phone")).toHaveLength(1);

  /* No other device left: no "Log out all others" */
  await expect(page.getByRole("button", { name: "Log out all others" })).toHaveCount(0);
});

test("81. Log out all other devices asks first, then ends them on the server", async ({ page, api }) => {
  await page.goto("/settings");
  await expect(page.locator("[data-session]")).toHaveCount(2);
  await page.getByRole("button", { name: "Log out all others" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("1 other session(s) will end");
  await dialog.getByRole("button", { name: "Log out others" }).click();
  await expect(page.locator("[data-session]")).toHaveCount(1);
  expect(api.find("DELETE", "/sessions")).toHaveLength(1);
});

test("82. Logout asks first; Cancel stays logged in", async ({ page, api }) => {
  await page.goto("/knots");
  await page.getByTitle("Account").click();
  const logout = page.getByRole("button", { name: "Logout" }).first();

  /* Readable in every theme (red text is faint in many), and red under the pointer */
  await expect(logout).not.toHaveClass(/(^| )text-error( |$)/);
  await logout.hover();
  await expect(logout).toHaveCSS("background-color", await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.className = "bg-error";
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  }));
  await logout.click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("Log out?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/knots/);
  expect(api.loggedOut).toBe(false);

  await page.getByTitle("Account").click();
  await page.getByRole("button", { name: "Logout" }).first().click();
  await page.locator("dialog[open]").getByRole("button", { name: "Logout" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(api.loggedOut).toBe(true);
});

test.describe("remember me", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  async function logIn(page: Page, remember: boolean) {
    await page.goto("/login");
    await page.fill("#username", TEST_USER.username);
    await page.fill("#password", TEST_USER.password);
    if (remember) await page.getByLabel("Remember me").check();
    await page.locator("form button[type=submit]").click();
    await expect(page).toHaveURL(/\/knots/, { timeout: 30_000 });
  }
  const storedKey = (page: Page) =>
    page.evaluate(() => ({
      local: localStorage.getItem("masterKey"),
      tab: sessionStorage.getItem("masterKey"),
    }));

  test("83. off (the default): the key stays in this tab, and the cookie ends with the browser", async ({ page, api, context, browser }) => {
    await logIn(page, false);
    expect(api.find("POST", "/login")[0]!.body!.remember).toBe(false);
    const key = await storedKey(page);
    expect(key.local).toBeNull();
    expect(key.tab).toBeTruthy();
    const cookie = (await context.cookies()).find((c) => c.name === "session")!;

    /* A session cookie */
    expect(cookie.expires).toBe(-1);

    /* A new tab gets the key from this one: no login */
    const second = await context.newPage();
    await second.goto("/knots");
    await expect(second).toHaveURL(/\/knots$/);
    await expect(second.getByTitle("Account")).toBeVisible();
    expect((await storedKey(second)).tab).toBe(key.tab);

    /* With no tab open (browser closed, cookie kept), the session is of no use */
    const later = await browser.newContext({ storageState: { cookies: [cookie], origins: [] } });
    const fresh = await later.newPage();
    await new MockApi().install(later);
    await fresh.goto("/knots");
    await expect(fresh).toHaveURL(/\/login/);
    await later.close();
  });

  test("84. on: the key stays on the device, and the cookie lasts a month", async ({ page, api, context }) => {
    await logIn(page, true);
    expect(api.find("POST", "/login")[0]!.body!.remember).toBe(true);
    const key = await storedKey(page);
    expect(key.local).toBeTruthy();
    expect(key.tab).toBeNull();
    const cookie = (await context.cookies()).find((c) => c.name === "session")!;
    const days = (cookie.expires * 1000 - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(27);
  });
});

test("92. the theme: the default from .env, then the user's pick, saved in the user attributes", async ({ page, api }) => {
  await page.goto("/knots");
  const theme = (name: string) => page.locator(`input.theme-controller[value=${name}]`);

  /* VITE_DEFAULT_THEME: on the page before the app starts, and checked in the picker */
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(DEFAULT_THEME);
  await expect(theme(DEFAULT_THEME)).toBeChecked();

  await theme("dracula").evaluate((el) => (el as HTMLInputElement).click());
  await expect.poll(() => api.find("POST", "/user/attr").length).toBe(1);
  api.masterKey = new Uint8Array(Buffer.from((await page.evaluate(() => localStorage.getItem("masterKey")))!, "base64"));
  expect(api.open(api.userAttrs!, "user_attributes")).toMatchObject({ theme: "dracula" });

  /* Kept on the device: a page that doesn't sync (the editor) has it after a reload */
  await expect(theme("dracula")).toBeChecked();

  /* The copy on the device is written right after the save */
  await page.waitForTimeout(300);
  await page.goto("/editor");
  await expect(theme("dracula")).toBeChecked();

  /* Another device picks a theme: it comes with the next sync */
  api.userAttrs = {
    ...api.seal({ knots: { labels: {}, categories: {} }, theme: "nord" }, "user_attributes"),
    user_id: "u1",
    key_version: 1,
    revision: ++api.revision,
    updated_at: "",
  };
  await page.goto("/knots");
  await expect(theme("nord")).toBeChecked();
});

test("133. the password can be changed: the current one is checked, other devices are logged out, the knots stay", async ({ page, api }) => {
  test.setTimeout(90_000);
  await newKnot(page, api, "Kept\nthrough the change");
  await page.goto("/settings");
  await expect(page.locator("[data-profile-name]")).toHaveText("Test User");
  const form = page.locator("form", { hasText: "Change password" });
  const fill = async (current: string, next: string, confirm = next) => {
    await form.getByLabel("Current password", { exact: true }).fill(current);
    await form.getByLabel("New password", { exact: true }).fill(next);
    await form.getByLabel("Repeat the new password").fill(confirm);
    await form.getByRole("button", { name: "Change password" }).click();
  };
  const result = page.locator("[data-password-result]");

  /* The two new ones must match (checked here: nothing is sent) */
  await fill(TEST_USER.password, "newpass12", "newpass13");
  await expect(result).toHaveText("The new passwords don't match.");
  expect(api.find("PUT", "/user/password")).toHaveLength(0);

  /* A wrong current password: refused by the server, and the session goes on */
  await fill("wrongpass1", "newpass12");
  await expect(result).toHaveText("The current password is wrong.", { timeout: 30_000 });
  await expect(page).toHaveURL(/\/settings$/);

  /* The right one: changed, and the other device is logged out */
  await fill(TEST_USER.password, "newpass12");
  await expect(result).toHaveText("Password changed. 1 other device(s) were logged out.", { timeout: 30_000 });
  await expect(page.locator("[data-session]")).toHaveCount(1);
  await expect(form.getByLabel("Current password")).toHaveValue("");

  /* Logging in again: the old password is refused, the new one opens the same knots */
  await logOut(page);
  await page.fill("#username", TEST_USER.username);
  await page.fill("#password", TEST_USER.password);
  await page.locator("form button[type=submit]").click();
  await expect(page.getByRole("alert")).toContainText("Wrong username or password.", { timeout: 30_000 });
  await page.fill("#password", "newpass12");
  await page.locator("form button[type=submit]").click();
  await expect(page).toHaveURL(/\/knots/, { timeout: 30_000 });
  await expect(card(page, "Kept")).toBeVisible();
  await card(page, "Kept").locator(".card-title").click();
  await expect(page.locator(".ProseMirror")).toContainText("through the change");
});
