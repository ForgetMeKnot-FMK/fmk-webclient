import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { MockApi, TEST_USER } from "./mock-api";

test("80. the avatar menu opens Settings: the profile and the account's sessions", async ({ page, api }) => {
  await page.goto("/knots");
  const avatar = page.getByTitle("Account");
  await expect(avatar).toHaveText("TU"); // Test User's initials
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
  await expect(rows.first().getByRole("button", { name: "Log out" })).toHaveCount(0); // not this one

  // Log out the other device: its session ends on the server
  await rows.nth(1).getByRole("button", { name: "Log out" }).click();
  await expect(rows).toHaveCount(1);
  expect(api.find("DELETE", "/sessions/s-phone")).toHaveLength(1);
  await expect(page.getByRole("button", { name: "Log out all other devices" })).toBeDisabled();
});

test("81. Log out all other devices asks first, then ends them on the server", async ({ page, api }) => {
  await page.goto("/settings");
  await expect(page.locator("[data-session]")).toHaveCount(2);
  await page.getByRole("button", { name: "Log out all other devices" }).click();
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
  await expect(logout).toHaveClass(/text-error/); // red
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
    expect(cookie.expires).toBe(-1); // a session cookie

    // A new tab gets the key from this one: no login
    const second = await context.newPage();
    await second.goto("/knots");
    await expect(second).toHaveURL(/\/knots$/);
    await expect(second.getByTitle("Account")).toBeVisible();
    expect((await storedKey(second)).tab).toBe(key.tab);

    // With no tab open (the browser was closed and the cookie kept), the session is of no use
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
