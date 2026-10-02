import { test, expect } from "./fixtures";
import { TEST_USER } from "./mock-api";

// Logs in through the real form (FMK.auth.login against the mock API) and stores the session
test("log in", async ({ page }) => {
  await page.goto("/login");
  await page.fill("#username", TEST_USER.username);
  await page.fill("#password", TEST_USER.password);
  await page.locator("form button[type=submit]").click();

  // Strict: a bounce to /login?redirect=/editor must not count as success
  await expect(page).toHaveURL((url) => url.pathname.startsWith("/editor"), { timeout: 30_000 });
  await expect
    .poll(async () => (await page.context().cookies()).some((c) => c.name === "session"))
    .toBe(true);

  await page.context().storageState({ path: "e2e/.auth/state.json" });
});
