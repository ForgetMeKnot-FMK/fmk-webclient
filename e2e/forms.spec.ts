import { expect, test } from "./fixtures";
import { TEST_USER } from "./mock-api";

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

test("25. navbar switches to the signed-in links right after login, and back on logout", async ({ page }) => {
  const nav = page.getByRole("navigation");
  await page.goto("/login");
  await page.fill("#username", TEST_USER.username);
  await page.fill("#password", TEST_USER.password);
  await page.locator("form button[type=submit]").click();
  await expect(page).toHaveURL(/\/knots$/, { timeout: 30_000 });
  await expect(nav.getByRole("link", { name: "Knots" })).toBeVisible(); // no refresh needed
  await expect(nav.getByRole("link", { name: "Login" })).toHaveCount(0);

  await nav.getByRole("button", { name: "Logout" }).click();
  await expect(nav.getByRole("link", { name: "Login" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Knots" })).toHaveCount(0);
});
