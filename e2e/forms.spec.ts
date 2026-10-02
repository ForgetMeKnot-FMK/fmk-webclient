import { expect, test } from "./fixtures";

// Logged out: the app sends signed-in users away from /login and /register
test.use({ storageState: { cookies: [], origins: [] } });

test("21. login/register validation", async ({ page, api }) => {
  await page.goto("/register");
  await page.fill("#name", "A");
  await page.fill("#username", "1bad");
  await page.fill("#password", "short");
  await page.locator("form button[type=submit]").click();
  await page.waitForTimeout(300);
  expect(api.find("POST", "/register")).toHaveLength(0);
  await expect(page.locator(".validator-hint").first()).toBeVisible();

  await page.fill("#name", "Ann");
  await page.fill("#username", "ann-1");
  await page.fill("#password", "password1");
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => api.find("POST", "/register").length, { timeout: 30_000 }).toBe(1);

  await page.goto("/login");
  await page.fill("#username", "1bad");
  await page.fill("#password", "short");
  await page.locator("form button[type=submit]").click();
  await page.waitForTimeout(300);
  expect(api.find("POST", "/prelogin")).toHaveLength(0);
});
