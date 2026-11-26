import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { MockApi } from "./mock-api";
import { seed } from "./seed";

/**
 * The default theme (VITE_DEFAULT_THEME), and a few with faint semantic colors.
 *
 * Some DaisyUI themes fail 4.5:1 with their own colors, so they are left out:
 * + valentine (text)
 * + coffee, dim, retro and sunset (colored cards)
 * + pastel and autumn (the avatar's neutral pair)
 */
const THEMES = ["lemonade", "light", "dark", "cupcake"];

/**
 * Checks the page's text contrast (axe's `color-contrast` rule, WCAG AA) in each theme.
 *
 * 1. Switch the theme the way the theme menu does (its radio), without saving it.
 * 2. Wait for the colors to settle: buttons and the logo animate their colors.
 * 3. Collect what axe reports, as "theme / state: element (ratio)".
 *
 * @param {Page} page The page, in the state to check
 * @param {string} state What is on screen (for the report)
 * @returns {Promise<string[]>} The failures, empty when every text is readable
 */
async function lowContrast(page: Page, state: string) {
  const out: string[] = [];
  for (const theme of THEMES) {
    await page.evaluate((t) => {
      const radio = document.querySelector<HTMLInputElement>(`input.theme-controller[value=${t}]`);
      if (radio) radio.checked = true;
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.waitForTimeout(800);
    const { violations } = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
    for (const v of violations)
      for (const n of v.nodes) {
        const ratio = (n.any[0]?.data as { contrastRatio?: number } | undefined)?.contrastRatio;
        out.push(`${theme} / ${state}: ${n.html.slice(0, 80)} (${ratio})`);
      }
  }
  return out;
}

test("130. text is readable (4.5:1) in the default theme and others with faint colors", async ({ page, api }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed(page, api, [
    { title: "Groceries", color: "warning", tags: ["food"], labels: ["l1", "l3"], category: "c2" },
    { title: "Plain one", tags: ["misc"], labels: ["l2"] },
  ]);
  const failures: string[] = [];
  await page.goto("/knots");
  await expect(page.locator(".card")).toHaveCount(2);

  /* Expanded: labels, categories, tags */
  await page.getByTitle("Toggle sidebar").click();
  failures.push(...(await lowContrast(page, "index")));
  await page.getByTitle("Account").click();
  failures.push(...(await lowContrast(page, "account menu")));

  await page.goto("/editor/k1");
  await expect(page.locator(".ProseMirror")).toBeVisible();
  await page.locator(".knot-vt").getByTitle("More").click();
  failures.push(...(await lowContrast(page, "editor")));

  await page.goto("/settings");
  await expect(page.locator("[data-session]").first()).toBeVisible();
  failures.push(...(await lowContrast(page, "settings")));

  await page.goto("/no/such/page");
  await expect(page.locator("[data-not-found]")).toBeVisible();
  failures.push(...(await lowContrast(page, "lost address")));

  expect(failures).toEqual([]);
});

test("149. logged out: the login form and its error are readable too", async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ storageState: undefined });
  await new MockApi().install(context);
  const page = await context.newPage();
  await page.goto("/login");
  await page.fill("#username", "nobody");
  await page.fill("#password", "wrongpass1");
  await page.locator("form button[type=submit]").click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await lowContrast(page, "login")).toEqual([]);
  await context.close();
});
