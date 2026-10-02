import { expect, newKnot, test } from "./fixtures";

test("13. session cookie, Bearer header, master key, logout", async ({ page, api, context }) => {
  await page.goto("/home");
  const cookie = (await context.cookies()).find((c) => c.name === "session")!;
  expect(cookie).toBeTruthy();
  // expect(cookie.secure).toBe(true);
  expect(cookie.secure).toBe(process.env.PW_BASE_URL?.startsWith("https") ?? false);
  expect(cookie.sameSite).toBe("Strict");
  expect(cookie.expires).toBe(-1); // session cookie: gone when the browser closes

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
