import { editor, expect, newKnot, test } from "./fixtures";

/* Knots and thread in the UI */

test("141. the knot is the loader, sits in the logo (FMK on phones), and ropes run under headings", async ({ page, api }) => {
  /* While the index loads: the knot, not a spinner */
  api.indexDelayMs = 1_500;
  await page.goto("/knots");
  await expect(page.locator("main [data-knot-loader]")).toBeVisible();
  await expect(page.locator(".loading-spinner")).toHaveCount(0);
  api.indexDelayMs = 0;

  await page.setViewportSize({ width: 1280, height: 800 });
  await newKnot(page, api, "Pinned one\nbody");
  await page.locator("button[title=Pin]").click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => api.find("PUT", "/knot/k1/attr").length).toBe(1);
  await newKnot(page, api, "Other one\nbody");
  await page.goto("/knots");
  const logo = page.locator(".app-nav a[href='/home']");

  /* The favicon's knot, in the theme's colors: the square follows a theme change */
  const icon = logo.locator("[data-logo-icon]");
  await expect(icon).toBeVisible();
  const fill = () => icon.locator("rect").evaluate((r) => getComputedStyle(r).fill);
  const before = await fill();

  /* As the theme menu switches it (its radio), without saving it */
  const theme = (t: string) =>
    page.evaluate((t) => {
      document.querySelector<HTMLInputElement>(`input.theme-controller[value=${t}]`)!.checked = true;
      document.documentElement.dataset.theme = t;
    }, t);
  await theme("dark");
  await expect.poll(fill).not.toBe(before);
  await theme("lemonade");
  await expect.poll(fill).toBe(before);
  await expect(logo.locator(".logo")).toHaveText("ForgetMeKnot");
  for (const name of ["Pinned", "Others"])
    await expect(page.locator("h2", { hasText: name }).locator("[data-rope-line]")).toBeVisible();

  await page.goto("/editor/k1");

  /* Under the toolbar */
  await expect(page.locator(".knot-vt [data-rope-line]")).toBeVisible();

  /* Phones: the knot, then FMK */
  await page.setViewportSize({ width: 360, height: 760 });
  const shown = () =>
    logo.locator(".logo > span").evaluateAll((parts) =>
      parts.filter((p) => p.getBoundingClientRect().width > 1).map((p) => p.textContent).join(""),
    );
  await expect.poll(shown).toBe("FMK");
  await expect(logo.locator("[data-logo-icon]")).toBeVisible();
});

test("142. an unknown address shows the lost-address page, with the way back", async ({ page }) => {
  await page.goto("/no/such/page");
  const lost = page.locator("[data-not-found]");
  await expect(lost).toContainText("This thread leads nowhere.");
  await expect(lost.locator("[data-knot-loader]")).toBeVisible();
  await lost.getByRole("link", { name: "Open your knots" }).click();
  await expect(page).toHaveURL(/\/knots$/);
});

test.describe("logged out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("143. logged out, the lost-address page leads home", async ({ page }) => {
    await page.goto("/nowhere");
    await page.locator("[data-not-found]").getByRole("link", { name: "Go home" }).click();
    await expect(page).toHaveURL(/\/home$/);
  });
});

test("144. a first save ties a knot in the status, and pinning shows a knot on the pin for a moment", async ({ page, api }) => {
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Knotted\nbody");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator("[data-tying]")).toBeVisible();

  /* Then the status again */
  await expect(page.locator("[data-tying]")).toBeHidden({ timeout: 5_000 });
  await expect(page.getByText(/^Tied /)).toBeVisible();
  await expect.poll(() => api.find("POST", "/knot").length).toBe(1);

  await page.locator("button[title=Pin]").click();
  const pin = page.locator("button[title=Unpin]");
  await expect(pin.locator("[data-tied]")).toBeVisible();
  await expect(pin.locator("[data-tied]")).toBeHidden({ timeout: 3_000 });

  /* The pin icon again */
  await expect(pin.locator("svg")).toBeVisible();
});

test("145. with reduced motion, neither moment plays", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/editor");
  await editor(page).click();
  await page.keyboard.type("Still\nbody");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText(/^Tied /)).toBeVisible();
  await expect(page.locator("[data-tying]")).toHaveCount(0);
  await page.locator("button[title=Pin]").click();
  await expect(page.locator("button[title=Unpin] [data-tied]")).toHaveCount(0);
});
