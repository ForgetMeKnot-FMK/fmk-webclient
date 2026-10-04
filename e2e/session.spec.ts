import { expect, newKnot, test } from "./fixtures";

test("13. session cookie, Bearer header, master key, logout", async ({ page, api, context }) => {
  await page.goto("/home");
  const cookie = (await context.cookies()).find((c) => c.name === "session")!;
  expect(cookie).toBeTruthy();
  // expect(cookie.secure).toBe(true);
  expect(cookie.secure).toBe(process.env.PW_BASE_URL?.startsWith("https") ?? false);
  expect(cookie.sameSite).toBe("Strict");
  // Kept for about a month (like the server's session), not just until the browser closes
  const days = (cookie.expires * 1000 - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(27);
  expect(days).toBeLessThan(32);

  await page.reload();
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();

  await newKnot(page, api, "Auth\nbody");
  expect(api.find("POST", "/knot")[0]!.auth).toBe(`Bearer ${decodeURIComponent(cookie.value)}`);
  expect(await page.evaluate(() => localStorage.getItem("masterKey"))).toBeTruthy();

  await page.getByRole("button", { name: "Logout" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect((await context.cookies()).find((c) => c.name === "session")).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem("masterKey"))).toBeNull();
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
  // Visible letters only (folded parts have no width)
  const shown = () =>
    page.locator(".logo > span").evaluateAll((parts) =>
      parts.filter((p) => p.getBoundingClientRect().width > 1).map((p) => p.textContent).join(""),
    );
  await page.goto("/knots");
  expect(await shown()).toBe("ForgetMeKnot");
  await page.waitForTimeout(3_800); // past the fold time
  expect(await shown()).toBe("ForgetMeKnot");
});
