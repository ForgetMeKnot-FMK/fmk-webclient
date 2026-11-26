import { card, editor, expect, logOut, newKnot, test } from "./fixtures";
import { TEST_USER } from "./mock-api";

test("13. session cookie, Bearer header, master key, logout", async ({ page, api, context, baseURL }) => {
  await page.goto("/home");
  const cookie = (await context.cookies()).find((c) => c.name === "session")!;
  expect(cookie).toBeTruthy();

  /* Secure only when the app is on HTTPS */
  expect(cookie.secure).toBe(baseURL!.startsWith("https:"));
  expect(cookie.sameSite).toBe("Strict");

  /* Kept for about a month (like the server's session), not just until the browser closes */
  const days = (cookie.expires * 1000 - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(27);
  expect(days).toBeLessThan(32);

  await page.reload();

  /* Still logged in */
  await expect(page.getByTitle("Account")).toBeVisible();

  await newKnot(page, api, "Auth\nbody");
  expect(api.find("POST", "/knot")[0]!.auth).toBe(`Bearer ${decodeURIComponent(cookie.value)}`);
  expect(await page.evaluate(() => localStorage.getItem("masterKey"))).toBeTruthy();

  await logOut(page);
  await expect(page).toHaveURL(/\/login/);

  /* The session ended on the server too */
  expect(api.loggedOut).toBe(true);
  expect((await context.cookies()).find((c) => c.name === "session")).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem("masterKey"))).toBeNull();
});

/* The Bearer header the app sends now (from the session cookie) */
async function bearer(context: import("@playwright/test").BrowserContext) {
  const cookie = (await context.cookies()).find((c) => c.name === "session")!;
  return `Bearer ${decodeURIComponent(cookie.value)}`;
}

/* Log in through the form, as TEST_USER of this test's mock */
async function logIn(page: import("@playwright/test").Page) {
  await page.fill("#username", TEST_USER.username);
  await page.fill("#password", TEST_USER.password);
  await page.locator("form button[type=submit]").click();
}

/* Type a new knot, then have the server reject the session as it is saved */
async function expireWhileEditing(page: import("@playwright/test").Page, api: import("./mock-api").MockApi) {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Written before expiry");

  /* The server's session expired */
  api.rejected.add(await bearer(page.context()));
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page).toHaveURL(/\/login\?.*expired=1/);
  await expect(page.getByRole("alert")).toContainText("Your session ended");

  /* Refused: the edit waits on the device */
  expect(api.knots.size).toBe(0);
  api.rejected.clear();
}

test.describe("logged in through this mock", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("70. a rejected session goes to login, and the edit is sent after logging in again", async ({ page, api }) => {
    await page.goto("/login");
    await logIn(page);
    await expect(page).toHaveURL(/\/knots/);
    await expireWhileEditing(page, api);

    /* The same user */
    await logIn(page);
    await expect(page).toHaveURL(/\/editor/);
    await expect.poll(() => api.knots.size).toBe(1);
    await page.goto("/knots");
    await expect(card(page, "Written before expiry")).toBeVisible();
  });
});

test("72. after a rejected session, another user's login drops the waiting edit", async ({ page, api }) => {
  /* The shared login used another mock, so this mock's TEST_USER has another key */
  await expireWhileEditing(page, api);
  await logIn(page);
  await expect(page).toHaveURL(/\/editor/);
  await page.goto("/knots");
  await expect(page.getByText("Written before expiry")).toHaveCount(0);
  expect(api.knots.size).toBe(0);
});

test("71. a session replaced by another tab's login: the new token is used", async ({ page, api, context, baseURL }) => {
  await newKnot(page, api, "Tab A");
  const old = await bearer(context);

  /* Another tab logged in: the server dropped this session */
  api.rejected.add(old);
  await context.addCookies([
    { name: "session", value: "newer-token", domain: new URL(baseURL!).hostname, path: "/", sameSite: "Strict" },
  ]);
  await page.keyboard.type(" edited");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.calls.some((c) => c.method === "PUT" && c.auth === old)).toBe(true);

  /* Not sent to login. The next save goes out with the newer token */
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/editor/);
  await page.keyboard.type(" again");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("PUT", /^\/knot\/k1$/).at(-1)?.auth).toBe("Bearer newer-token");
});

test("32. full screen toggle in the navbar", async ({ page }) => {
  await page.goto("/home");
  await page.locator("[title='Full screen']").click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await page.locator("[title='Exit full screen']").click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await expect(page.locator("[title='Full screen']")).toBeVisible();
});

test("55. the logo always reads ForgetMeKnot (folding to FMK is switched off)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });

  /* Visible letters only (folded parts have no width) */
  const shown = () =>
    page.locator(".logo > span").evaluateAll((parts) =>
      parts.filter((p) => p.getBoundingClientRect().width > 1).map((p) => p.textContent).join(""),
    );
  await page.goto("/knots");
  expect(await shown()).toBe("ForgetMeKnot");

  /* Past the fold time */
  await page.waitForTimeout(3_800);
  expect(await shown()).toBe("ForgetMeKnot");
});

test.describe("logged out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("65. login runs Argon2 in a worker: the page never freezes", async ({ page, api }) => {
    /* The settings real accounts use (256 MiB, about half a second) */
    api.useRealKdf();
    await page.goto("/login");
    await page.fill("#username", TEST_USER.username);
    await page.fill("#password", TEST_USER.password);
    await page.evaluate(() => {
      const w = window as unknown as { longest: number };
      w.longest = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.longest = Math.max(w.longest, e.duration);
      }).observe({ type: "longtask" });
    });
    const worker = page.waitForEvent("worker");
    await page.locator("form button[type=submit]").click();
    expect((await worker).url()).toContain("kdf.worker");
    await expect.poll(async () => (await page.context().cookies()).some((c) => c.name === "session"), { timeout: 30_000 }).toBe(true);
    const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest);

    /* The page never freezes while Argon2 runs */
    expect(longest).toBeLessThan(100);
  });

  test("66. while login works, it shows what it is doing, and the form is locked", async ({ page, api }) => {
    /* Slow enough to see */
    api.useRealKdf();
    await page.goto("/login");
    await page.fill("#username", TEST_USER.username);
    await page.fill("#password", TEST_USER.password);
    await page.locator("form button[type=submit]").click();

    /* Locked at once. The knot and a step line show (typed out, so maybe only begun) */
    await expect(page.locator("#password")).toBeDisabled();
    await expect(page.locator("form button[type=submit]")).toBeDisabled();
    const progress = page.getByRole("status");
    await expect(progress.locator("[data-knot-loader]")).toBeVisible();
    await expect(progress).toContainText(/Fi|St/);
    await expect.poll(async () => (await page.context().cookies()).some((c) => c.name === "session"), { timeout: 30_000 }).toBe(true);
  });
});

test("85. a session ended while the page loads goes to login, and back to the same page after", async ({ page, api, context }) => {
  await page.goto("/knots");
  await expect(page.getByTitle("Account")).toBeVisible();

  /* Ended on another device */
  api.rejected.add(await bearer(context));
  await page.reload();
  await expect(page).toHaveURL(/\/login\?redirect=%2Fknots&expired=1|\/login\?redirect=\/knots&expired=1/);
});

test("86. icons ship with the app: nothing is fetched from Iconify, and icon buttons show their icon", async ({ page, api }) => {
  const outside: string[] = [];

  /* Iconify's API servers (not the local @iconify/vue module) */
  page.on("request", (r) => /(iconify\.design|simplesvg\.com|unisvg\.com)$/.test(new URL(r.url()).hostname) && outside.push(r.url()));
  const iconButtons = async (where: string) => {
    const empty = await page
      .locator("button:has(svg), [role=button]:has(svg), .btn")

      /* Menus hold color swatches: buttons without an icon by design */
      .evaluateAll((els) =>
        els
          .filter((e) => e.matches("[title]") && !e.closest(".dropdown-content") && !e.textContent!.trim() && !e.querySelector("svg"))
          .map((e) => e.getAttribute("title")),
      );
    expect(empty, `${where}: icon buttons without an icon`).toEqual([]);
  };

  await page.goto("/knots");
  await expect(page.getByTitle("Account").locator("text=TU")).toBeVisible();
  await iconButtons("index");
  await page.goto("/editor");
  await page.locator(".ProseMirror").click();
  await page.getByTitle("Insert table").click();
  await page.getByRole("button", { name: "Insert 3 × 3 table" }).click();
  await expect(page.getByTitle("Add row below").locator("svg")).toBeVisible();
  await iconButtons("editor");
  await page.goto("/settings");
  await expect(page.locator("[data-session] svg").first()).toBeVisible();
  await iconButtons("settings");
  expect(outside).toEqual([]);
  expect(api.calls.length).toBeGreaterThan(0);
});

test("89. logged in, the login and register pages go on to the knots (or the redirect)", async ({ page }) => {
  await page.goto("/login");
  await expect(page).toHaveURL(/\/knots$/);
  await page.goto("/register");
  await expect(page).toHaveURL(/\/knots$/);
  await page.goto("/login?redirect=/settings");
  await expect(page).toHaveURL(/\/settings$/);

  /* The app bar's own links never offer them */
  await expect(page.getByRole("link", { name: "Login" })).toHaveCount(0);
});
