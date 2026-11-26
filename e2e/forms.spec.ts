import { expect, logOut, test } from "./fixtures";
import { TEST_USER } from "./mock-api";

/* Logged out: the app sends signed-in users away from /login and /register */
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

test("73. a failed login says why, and the form can be used again", async ({ page, api }) => {
  const alert = page.getByRole("alert");
  const submit = page.locator("form button[type=submit]");
  await page.goto("/login");

  /* Unknown username and wrong password give the same message */
  await page.fill("#username", "nobody");
  await page.fill("#password", TEST_USER.password);
  await submit.click();
  await expect(alert).toHaveText("Wrong username or password.");
  await page.fill("#username", TEST_USER.username);
  await page.fill("#password", "wrongpass1");
  await submit.click();
  await expect(alert).toHaveText("Wrong username or password.", { timeout: 30_000 });
  await expect(page).toHaveURL(/\/login/);

  api.offline = true;
  await page.fill("#password", TEST_USER.password);
  await submit.click();
  await expect(alert).toContainText("Check your connection");

  api.offline = false;
  await submit.click();
  await expect(page).toHaveURL(/\/knots$/, { timeout: 30_000 });
});

test("25. navbar switches to the signed-in links right after login, and back on logout", async ({ page }) => {
  /* The app bar (the index has a sidebar nav too) */
  const nav = page.locator(".app-nav");
  await page.goto("/login");
  await page.fill("#username", TEST_USER.username);
  await page.fill("#password", TEST_USER.password);
  await page.locator("form button[type=submit]").click();
  await expect(page).toHaveURL(/\/knots$/, { timeout: 30_000 });

  /* No refresh needed */
  await expect(nav.getByRole("link", { name: "Knots" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Login" })).toHaveCount(0);

  await logOut(page);
  await expect(nav.getByRole("link", { name: "Login" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Knots" })).toHaveCount(0);
});

test("67. registering shows a welcome, and Log in opens the login with the username filled in", async ({ page, api }) => {
  await page.goto("/register");
  await page.fill("#name", "Ann");
  await page.fill("#username", "ann-1");
  await page.fill("#password", "password1");

  /* Failure first: an error, and the form stays */
  api.registerFails = true;
  await page.locator("form button[type=submit]").click();
  await expect(page.getByRole("alert")).toContainText("Couldn't create the account");
  await expect(page.locator("[data-registered]")).toHaveCount(0);

  api.registerFails = false;
  await page.locator("form button[type=submit]").click();
  const done = page.locator("[data-registered]");
  await expect(done).toContainText("Your account is ready");
  await expect(done).toContainText("Welcome, Ann");
  await done.getByRole("link", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/login\?username=ann-1/);
  await expect(page.locator("#username")).toHaveValue("ann-1");
});


test("102. the home page says what the app is, and leads to register or log in", async ({ page }) => {
  await page.goto("/home");
  await expect(page.locator("h1")).toHaveText("ForgetMeKnot");
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page).toHaveURL(/\/register$/);
  await page.goto("/home");
  await page.locator("main").getByRole("link", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("134. the browser tab shows the app's name and its knot icon", async ({ page, request }) => {
  await page.goto("/home");
  await expect(page).toHaveTitle("ForgetMeKnot");

  /* Every icon the page points to is there, with the right type */
  const icons = await page.locator("link[rel=icon], link[rel=apple-touch-icon]").evaluateAll((links) =>
    links.map((l) => (l as HTMLLinkElement).href),
  );
  expect(icons).toHaveLength(3);
  for (const href of icons) {
    const res = await request.get(href);
    expect(res.ok(), href).toBe(true);
    expect(res.headers()["content-type"], href).toMatch(/^image\//);
  }
});
